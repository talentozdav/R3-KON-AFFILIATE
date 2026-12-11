import crypto from 'crypto';
import { supabaseAdmin, assertSupabaseInProduction, resolveAppOrigin } from '../supabase.js';
import { sendAffiliateKycInvitation } from './mailer.js';

const BUCKET = 'r3-client-kyc-documents';
const MAX_BYTES = 10 * 1024 * 1024;
const MIME = ['image/jpeg','image/png','image/webp','application/pdf'];

function fail(message: string, status = 400): never {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  throw error;
}
function safeFilename(value: string) {
  return String(value || 'document').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0,120) || 'document';
}
function mapRow(row: any) {
  return {
    id: row.id,
    applicationId: row.affiliate_application_id,
    affiliateId: row.affiliate_id,
    referenceNumber: row.reference_number || null,
    fullName: row.legal_full_name,
    email: row.verified_email,
    country: row.country,
    verificationStatus: row.verification_status,
    kycInvitationSentAt: row.kyc_invitation_sent_at,
    dateOfBirth: row.date_of_birth,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    stateProvince: row.state_province,
    postalCode: row.postal_code,
    governmentIdType: row.government_id_type,
    governmentIdLast4: row.government_id_last4,
    consentAccepted: row.consent_accepted,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    actionRequiredMessage: row.action_required_message,
    rejectionReason: row.rejection_reason,
    updatedAt: row.updated_at
  };
}
async function ensureAffiliateDossier(app: any) {
  const {data: existing,error: lookupError}=await supabaseAdmin!.from('affiliate_identity_verifications')
    .select('*').eq('affiliate_application_id',app.id).maybeSingle();
  if(lookupError) throw new Error(lookupError.message);
  if(existing) return existing;
  const {data: affiliate}=await supabaseAdmin!.from('affiliates').select('id,user_id')
    .eq('email',app.email).maybeSingle();
  const {data,error}=await supabaseAdmin!.from('affiliate_identity_verifications').insert({
    affiliate_application_id:app.id,
    affiliate_id:affiliate?.id || app.activated_affiliate_id || null,
    user_id:affiliate?.user_id || null,
    legal_full_name:app.full_name,
    verified_email:app.email.toLowerCase(),
    country:app.country,
    verification_status:'not_started',
    kyc_invitation_sent_at:null
  }).select('*').single();
  if(error || !data) throw new Error(error?.message || 'Unable to create affiliate KYC dossier');
  return data;
}
async function resolveAffiliate(user:{id:string;email:string}) {
  if(!supabaseAdmin) { assertSupabaseInProduction(); fail('KYC service unavailable',503); }
  const email=String(user.email||'').toLowerCase();
  const {data: app,error}=await supabaseAdmin.from('affiliate_applications').select('*')
    .eq('email',email).eq('status','APPROVED').order('submitted_at',{ascending:false}).limit(1).maybeSingle();
  if(error) throw new Error(error.message);
  if(!app) fail('No approved affiliate partnership application was found for this account.',404);
  const dossier=await ensureAffiliateDossier(app);
  if(!dossier.user_id) {
    await supabaseAdmin.from('affiliate_identity_verifications').update({user_id:user.id,updated_at:new Date().toISOString()}).eq('id',dossier.id);
    dossier.user_id=user.id;
  }
  if(dossier.user_id !== user.id) fail('This KYC dossier is not assigned to the signed-in affiliate account.',403);
  return {app,dossier};
}
async function addHistory(verificationId:string, previousStatus:string|null, newStatus:string, action:string, actor:{id?:string;email:string;role:string}, applicantMessage?:string) {
  const {error}=await supabaseAdmin!.from('affiliate_kyc_review_history').insert({
    verification_id:verificationId,previous_status:previousStatus,new_status:newStatus,action,
    actor_id:actor.id||null,actor_email:actor.email,actor_role:actor.role,applicant_message:applicantMessage||null
  });
  if(error) console.error('[Affiliate KYC] history insert failed:',error.message);
}
export async function getAffiliateKycStatus(user:{id:string;email:string}) {
  const {app,dossier}=await resolveAffiliate(user);
  const {data:docs,error}=await supabaseAdmin!.from('affiliate_kyc_documents').select('id,document_type,original_filename,mime_type,file_size_bytes,upload_status,uploaded_at')
    .eq('verification_id',dossier.id).eq('upload_status','uploaded').order('uploaded_at',{ascending:false});
  if(error) throw new Error(error.message);
  const {data:history}=await supabaseAdmin!.from('affiliate_kyc_review_history').select('id,previous_status,new_status,action,applicant_message,created_at')
    .eq('verification_id',dossier.id).order('created_at',{ascending:false});
  return {application:{id:app.id,referenceNumber:app.reference_number,status:app.status},verification:mapRow({...dossier,reference_number:app.reference_number}),canStart:!!dossier.kyc_invitation_sent_at && ['not_started','action_required'].includes(dossier.verification_status),documents:docs||[],history:history||[]};
}
export async function getAffiliateKycQueue() {
  if(!supabaseAdmin){assertSupabaseInProduction();return [];}
  const {data:apps,error}=await supabaseAdmin.from('affiliate_applications').select('*').eq('status','APPROVED').order('submitted_at',{ascending:false});
  if(error) throw new Error(error.message);
  const rows=[];
  for(const app of apps||[]) {
    const dossier=await ensureAffiliateDossier(app);
    const {data:docs}=await supabaseAdmin.from('affiliate_kyc_documents').select('id,document_type,original_filename,mime_type,file_size_bytes,upload_status,uploaded_at').eq('verification_id',dossier.id).eq('upload_status','uploaded').order('uploaded_at',{ascending:false});
    rows.push({...mapRow({...dossier,reference_number:app.reference_number}),documents:docs||[]});
  }
  return rows;
}
export async function requestAffiliateKyc(applicationId:string, actor:{id:string;email:string;role:string}) {
  if(!supabaseAdmin){assertSupabaseInProduction();fail('KYC service unavailable',503);}
  const {data:app,error:appError}=await supabaseAdmin.from('affiliate_applications').select('*').eq('id',applicationId).eq('status','APPROVED').maybeSingle();
  if(appError) throw new Error(appError.message);
  if(!app) fail('Only approved affiliate applications can be sent for KYC.',409);
  const dossier=await ensureAffiliateDossier(app);
  if(dossier.kyc_invitation_sent_at) fail('A KYC request has already been sent for this affiliate.',409);
  if(dossier.verification_status!=='not_started') fail('This KYC dossier has already progressed and cannot be re-invited.',409);
  const now=new Date().toISOString();
  const {data:updated,error}=await supabaseAdmin.from('affiliate_identity_verifications')
    .update({kyc_invitation_sent_at:now,updated_at:now}).eq('id',dossier.id).is('kyc_invitation_sent_at',null).select('*').single();
  if(error || !updated) throw new Error(error?.message || 'KYC request was already processed.');
  const origin=resolveAppOrigin();
  const sent=await sendAffiliateKycInvitation({
    email:app.email,fullName:app.full_name,referenceNumber:app.reference_number,
    verificationUrl:`${origin}/affiliate/portal?tab=kyc`
  });
  if(!sent.success) {
    await supabaseAdmin.from('affiliate_identity_verifications').update({kyc_invitation_sent_at:null,updated_at:new Date().toISOString()}).eq('id',dossier.id);
    fail(`KYC email could not be sent: ${sent.error||'Email provider error'}`,502);
  }
  await addHistory(dossier.id,'not_started','not_started','kyc_requested',actor);
  return {verificationId:dossier.id,emailMessageId:sent.messageId,requestedAt:now};
}
export async function submitAffiliateKyc(user:{id:string;email:string}, body:any) {
  const {app,dossier}=await resolveAffiliate(user);
  if(!dossier.kyc_invitation_sent_at) fail('KYC has not yet been requested by R3 Compliance.',403);
  if(!['not_started','action_required'].includes(dossier.verification_status)) fail('This KYC dossier is not editable.',409);
  const {data:identityDocs,error:docsError}=await supabaseAdmin!.from('affiliate_kyc_documents').select('id').eq('verification_id',dossier.id).eq('upload_status','uploaded').eq('document_type','passport').limit(1);
  if(docsError) throw new Error(docsError.message);
  if(!identityDocs?.length) fail('Upload a government identity document before submitting your KYC.',400);
  const fullName=String(body.legalFullName||'').trim();
  const country=String(body.country||app.country||'').trim();
  const idType=String(body.governmentIdType||'').trim();
  const idLast4=String(body.governmentIdLast4||'').replace(/\D/g,'').slice(-4);
  if(fullName.length<3 || !country || !idType || idLast4.length!==4 || body.consentAccepted!==true) fail('Enter your legal name, country, ID type, last four ID digits and accept the KYC consent.');
  const now=new Date().toISOString();
  const {data:updated,error}=await supabaseAdmin!.from('affiliate_identity_verifications').update({
    legal_full_name:fullName,country,date_of_birth:body.dateOfBirth||null,address_line1:String(body.addressLine1||'').trim()||null,
    address_line2:String(body.addressLine2||'').trim()||null,city:String(body.city||'').trim()||null,
    state_province:String(body.stateProvince||'').trim()||null,postal_code:String(body.postalCode||'').trim()||null,
    government_id_type:idType,government_id_last4:idLast4,consent_accepted:true,consent_version:'2026-12-v1',
    consent_timestamp:now,verification_status:'under_review',submitted_at:now,updated_at:now
  }).eq('id',dossier.id).select('*').single();
  if(error||!updated) throw new Error(error?.message||'Unable to submit affiliate KYC.');
  await addHistory(dossier.id,dossier.verification_status,'under_review','submitted',{id:user.id,email:user.email,role:'affiliate'});
  return mapRow({...updated,reference_number:app.reference_number});
}
export async function uploadAffiliateKycDocument(user:{id:string;email:string}, body:any) {
  const {app,dossier}=await resolveAffiliate(user);
  if(!dossier.kyc_invitation_sent_at || !['not_started','action_required'].includes(dossier.verification_status)) fail('KYC upload is not currently available.',403);
  const type=String(body.documentType||'').trim();
  if(!['passport','national_id','drivers_license','proof_of_address','selfie','supplemental'].includes(type)) fail('Unsupported document type.');
  const mime=String(body.mimeType||'').toLowerCase();
  if(!MIME.includes(mime)) fail('Unsupported file type. Use JPEG, PNG, WEBP or PDF.');
  const raw=String(body.contentBase64||'').replace(/^data:[^;]+;base64,/,'');
  const buffer=Buffer.from(raw,'base64');
  if(!buffer.length||buffer.length>MAX_BYTES) fail('File must be between 1 byte and 10 MB.');
  const valid=(mime==='image/jpeg'&&buffer.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))||
    (mime==='image/png'&&buffer.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))||
    (mime==='image/webp'&&buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP')||
    (mime==='application/pdf'&&buffer.subarray(0,4).toString()==='%PDF');
  if(!valid) fail('File content does not match its declared type.');
  const ext=mime==='image/jpeg'?'jpg':mime==='image/png'?'png':mime==='image/webp'?'webp':'pdf';
  const path=`affiliate/${user.id}/${dossier.id}/${type}/${crypto.randomUUID()}.${ext}`;
  const {error:uploadError}=await supabaseAdmin!.storage.from(BUCKET).upload(path,buffer,{contentType:mime,upsert:false});
  if(uploadError) throw new Error(uploadError.message);
  const {data,error}=await supabaseAdmin!.from('affiliate_kyc_documents').insert({
    verification_id:dossier.id,affiliate_application_id:app.id,user_id:user.id,document_type:type,
    storage_bucket:BUCKET,storage_path:path,original_filename:safeFilename(body.filename),mime_type:mime,
    file_size_bytes:buffer.length,sha256_checksum:crypto.createHash('sha256').update(buffer).digest('hex'),upload_status:'uploaded'
  }).select('id,document_type,original_filename,mime_type,file_size_bytes,upload_status,uploaded_at').single();
  if(error||!data) throw new Error(error?.message||'Unable to save document metadata.');
  return data;
}
export async function decideAffiliateKyc(id:string,decision:'approve'|'reject'|'request_info',message:string,notes:string,actor:{id:string;email:string;role:string}) {
  if(!supabaseAdmin){assertSupabaseInProduction();fail('KYC service unavailable',503);}
  const {data:row,error}=await supabaseAdmin.from('affiliate_identity_verifications').select('*').eq('id',id).maybeSingle();
  if(error) throw new Error(error.message);
  if(!row) fail('Affiliate KYC dossier not found.',404);
  if(decision!=='approve'&&String(message||'').trim().length<5) fail('A clear applicant-facing message is required.');
  const status=decision==='approve'?'approved':decision==='reject'?'rejected':'action_required';
  const now=new Date().toISOString();
  const {data:updated,error:updateError}=await supabaseAdmin.from('affiliate_identity_verifications').update({
    verification_status:status,action_required_message:decision==='request_info'?message:null,
    rejection_reason:decision==='reject'?message:null,internal_compliance_notes:notes||null,
    reviewed_at:now,reviewed_by:actor.id,reviewed_by_email:actor.email,reviewed_by_role:actor.role,updated_at:now
  }).eq('id',id).select('*').single();
  if(updateError||!updated) throw new Error(updateError?.message||'Unable to record compliance decision.');
  await addHistory(id,row.verification_status,status,decision,{id:actor.id,email:actor.email,role:actor.role},message);
  return mapRow(updated);
}

export async function createAffiliateKycDocumentSignedUrl(docId:string) {
  if(!supabaseAdmin){assertSupabaseInProduction();fail('KYC storage unavailable',503);}
  const {data:doc,error}=await supabaseAdmin.from('affiliate_kyc_documents').select('*').eq('id',docId).eq('upload_status','uploaded').maybeSingle();
  if(error) throw new Error(error.message);
  if(!doc) fail('Affiliate KYC document not found.',404);
  const {data,error:signError}=await supabaseAdmin.storage.from(BUCKET).createSignedUrl(doc.storage_path,120);
  if(signError||!data?.signedUrl) throw new Error(signError?.message||'Unable to sign document URL.');
  return {signedUrl:data.signedUrl,expiresInSeconds:120,mimeType:doc.mime_type,originalFilename:doc.original_filename};
}
