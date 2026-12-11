import { Resend } from 'resend';

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const DEFAULT_FROM_EMAIL = process.env.RESEND_FROM_EMAIL || 'R3 Contingencies <services@r3-konaffiliate.online>';
const FALLBACK_FROM_EMAIL = 'R3 Contingencies <onboarding@resend.dev>';

let resendInstance: Resend | null = null;

if (RESEND_API_KEY) {
  try {
    resendInstance = new Resend(RESEND_API_KEY);
    console.log('[R3 Mailer] Resend API initialized successfully.');
  } catch (err: any) {
    console.error('[R3 Mailer] Failed to initialize Resend:', err.message);
  }
} else {
  console.warn('[R3 Mailer] RESEND_API_KEY is not set. Outbound emails will be simulated and logged.');
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Core dispatch function with graceful domain fallback and technical logging
 */
async function dispatchEmail(params: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<SendEmailResult> {
  const { to, subject, html, text } = params;

  if (!resendInstance) {
    console.log(`[R3 Mailer Simulation] To: ${to} | Subject: "${subject}"`);
    return {
      success: false,
      error: 'RESEND_API_KEY is not configured in this environment.'
    };
  }

  try {
    // Attempt with primary verified domain
    const response = await resendInstance.emails.send({
      from: DEFAULT_FROM_EMAIL,
      to,
      subject,
      html,
      text: text || html.replace(/<[^>]+>/g, ' ')
    });

    if (response.error) {
      // If domain verification is still in progress on Resend, attempt with onboarding fallback
      if (response.error.message?.includes('domain') || response.error.message?.includes('not verified')) {
        console.warn('[R3 Mailer] Primary domain not yet verified. Retrying via Resend onboarding address...');
        const fallbackRes = await resendInstance.emails.send({
          from: FALLBACK_FROM_EMAIL,
          to,
          subject,
          html,
          text: text || html.replace(/<[^>]+>/g, ' ')
        });

        if (fallbackRes.error) {
          return { success: false, error: fallbackRes.error.message };
        }
        return { success: true, messageId: fallbackRes.data?.id };
      }

      return { success: false, error: response.error.message };
    }

    return { success: true, messageId: response.data?.id };
  } catch (err: any) {
    console.error('[R3 Mailer Exception]:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Event 1: Client Account Creation & Portal Invitation
 */
export async function sendClientAccountInvitation(params: {
  email: string;
  fullName: string;
  invitationUrl: string;
  referenceNumber: string;
}): Promise<SendEmailResult> {
  const { email, fullName, invitationUrl, referenceNumber } = params;
  const safeFullName = escapeHtml(fullName);
  const safeInvitationUrl = escapeHtml(invitationUrl);
  const safeReferenceNumber = escapeHtml(referenceNumber);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <div style="border-bottom: 2px solid #0A192F; padding-bottom: 16px; margin-bottom: 24px;">
          <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0; font-size: 24px; letter-spacing: 0.5px;">R3 CONTINGENCIES</h2>
          <span style="font-size: 11px; color: #D4AF37; text-transform: uppercase; letter-spacing: 2px; font-weight: 600;">Executive Client Coordination</span>
        </div>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeFullName},
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Your formal client registration with R3 Contingencies has been recorded under reference:
          <strong style="color: #0A192F; font-family: monospace;">${safeReferenceNumber}</strong>.
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          To complete your membership setup, access your encrypted case dossier, and configure your credentials for the private Client Portal, please activate your account below:
        </p>

        <div style="text-align: center; margin: 32px 0;">
          <a href="${safeInvitationUrl}" style="background-color: #0A192F; color: #FAF9F6; padding: 14px 28px; text-decoration: none; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 600; display: inline-block; border: 1px solid #1A2E4C;">
            Activate Client Account
          </a>
        </div>

        <p style="font-size: 12px; line-height: 1.5; color: #718096;">
          If the button above does not render, paste the following link directly into your browser:<br/>
          <span style="font-family: monospace; word-break: break-all; color: #4A5568;">${safeInvitationUrl}</span>
        </p>

        <div style="border-top: 1px solid #E2DDD3; margin-top: 36px; padding-top: 20px; font-size: 11px; color: #A0AEC0; line-height: 1.4;">
          <p style="margin: 0;">R3 Contingencies · Global Client &amp; Partner Coordination</p>
          <p style="margin: 4px 0 0 0;">Confidential Inquiries: services@r3-konaffiliate.online | +1(931)366-0615</p>
        </div>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: `R3 Contingencies — Account Invitation [Ref: ${safeReferenceNumber}]`,
    html
  });
}

/**
 * Event 2: Account Activation Confirmation
 */
export async function sendClientActivationConfirmation(params: {
  email: string;
  fullName: string;
}): Promise<SendEmailResult> {
  const { email, fullName } = params;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Account Activated</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${fullName},
        </p>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Your private Client Portal account is now active. You may securely sign in at any time to review coordination status, submit advisory briefs, and coordinate with our crisis intake secretariat.
        </p>
        <p style="font-size: 11px; color: #718096; margin-top: 30px;">
          R3 Contingencies Secretariat · services@r3-konaffiliate.online
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: 'R3 Contingencies — Client Portal Account Active',
    html
  });
}

/**
 * Event 3: Password Reset Instructions
 */
export async function sendPasswordResetEmail(params: {
  email: string;
  resetUrl: string;
}): Promise<SendEmailResult> {
  const { email, resetUrl } = params;

  const html = `
    <div style="font-family: sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h3 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 16px 0;">Password Reset Request</h3>
        <p style="font-size: 13px; color: #4A5568; line-height: 1.6;">
          A request to reset the credentials for your authorized R3 account has been initiated. If you made this request, please proceed below:
        </p>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${resetUrl}" style="background: #0A192F; color: #fff; padding: 12px 24px; text-decoration: none; font-size: 12px; letter-spacing: 1px; text-transform: uppercase;">
            Reset Credentials
          </a>
        </div>
        <p style="font-size: 11px; color: #A0AEC0;">
          This link will expire in 60 minutes. If you did not initiate this request, no action is required.
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: 'R3 Contingencies — Password Reset Request',
    html
  });
}

/**
 * Event 4: Client Registration Confirmation
 */
export async function sendClientRegistrationConfirmation(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
}): Promise<SendEmailResult> {
  const { email, fullName, referenceNumber } = params;
  const safeFullName = escapeHtml(fullName);
  const safeReferenceNumber = escapeHtml(referenceNumber);

  const html = `
    <div style="font-family: sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h3 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Registration Received</h3>
        <p style="font-size: 14px; color: #2D3748; line-height: 1.6;">
          Dear ${safeFullName}, your client registration has been received under reference <strong>${safeReferenceNumber}</strong>. R3 will review your registration and send your account activation link immediately after approval.
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: `R3 Contingencies — Client Registration Received [${safeReferenceNumber}]`,
    html
  });
}

/**
 * Event 5: Affiliate Application Confirmation
 */
export async function sendAffiliateRegistrationConfirmation(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
}): Promise<SendEmailResult> {
  const { email, fullName, referenceNumber } = params;

  const html = `
    <div style="font-family: sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h3 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Partnership Application Received</h3>
        <p style="font-size: 14px; color: #2D3748; line-height: 1.6;">
          Dear ${fullName}, your application for the R3 Global Affiliate Network has been logged under reference <strong>${referenceNumber}</strong>. Our Intake Committee will complete due diligence review within 2 business days.
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: `R3 Global Affiliate Network — Application Logged [${referenceNumber}]`,
    html
  });
}


/**
 * Event 5b: Affiliate Application Status Update
 * Sent whenever an administrator changes an application's review status.
 */
export async function sendAffiliateApplicationStatusUpdate(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  status: string;
  statusNotes?: string;
  activationUrl?: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeStatus = escapeHtml(params.status.replace(/_/g, ' '));
  const safeNotes = escapeHtml(params.statusNotes || '');
  const safeActivationUrl = params.activationUrl ? escapeHtml(params.activationUrl) : '';
  const statusMessage = params.status === 'APPROVED'
    ? 'Your partnership application has been approved. Use the secure activation link below to create your partner portal credentials. You will need your registered email address, application reference number and a password.'
    : params.status === 'REJECTED'
      ? 'After review, R3 is unable to approve your partnership application at this time.'
      : params.status === 'INFORMATION_REQUESTED'
        ? 'The review team needs additional information before it can complete the assessment. Please review the message below and respond through the R3 contact channel.'
        : params.status === 'UNDER_REVIEW'
          ? 'Your partnership application is now under review by the R3 team.'
          : 'Your partnership application status has been updated by the R3 review team.';

  const html = `
    <div style="font-family: Arial, sans-serif; background:#FAF9F6; padding:32px 16px; color:#0A192F;">
      <div style="max-width:600px; margin:0 auto; background:#fff; border:1px solid #E2DDD3; padding:32px;">
        <h2 style="font-family:Georgia,serif; margin:0 0 20px;">R3 CONTINGENCIES</h2>
        <h3 style="margin:0 0 12px;">Partnership Application Update</h3>
        <p>Dear ${safeName},</p>
        <p>${statusMessage}</p>
        <p>Application reference: <strong>${safeRef}</strong></p>
        <p>Current status: <strong>${safeStatus}</strong></p>
        ${safeActivationUrl ? `<div style="text-align:center;margin:28px 0;"><a href="${safeActivationUrl}" style="display:inline-block;background:#0A192F;color:#FAF9F6;padding:14px 26px;text-decoration:none;font-weight:600;">Activate Partner Account</a></div>` : ''}
        ${safeNotes ? `<div style="padding:16px; background:#f8fafc; border:1px solid #e2e8f0;"><strong>Message from the review team</strong><p style="white-space:pre-wrap;">${safeNotes}</p></div>` : ''}
        <p style="font-size:12px;color:#64748b;margin-top:28px;">For assistance, contact services@r3-konaffiliate.online.</p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Global Affiliate Network — Application Status: ${params.status.replace(/_/g, ' ')} [${params.referenceNumber}]`,
    html
  });
}

export const sendAffiliateApplicationConfirmation = sendAffiliateRegistrationConfirmation;

/**
 * Event 6: Affiliate Approval & Activation Instructions
 */
export async function sendAffiliateApprovalActivation(params: {
  email: string;
  fullName: string;
  referralCode: string;
  activationUrl?: string;
  loginUrl?: string;
  approvedRatePercent?: number;
  referenceNumber?: string;
}): Promise<SendEmailResult> {
  const { email, fullName, referralCode } = params;
  const activationUrl = params.activationUrl || params.loginUrl || 'https://r3-konaffiliate.online/affiliate/portal?mode=login';

  const html = `
    <div style="font-family: sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <div style="border-bottom: 2px solid #0A192F; padding-bottom: 16px; margin-bottom: 24px;">
          <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0; font-size: 24px;">R3 CONTINGENCIES</h2>
          <span style="font-size: 11px; color: #D4AF37; text-transform: uppercase; letter-spacing: 2px; font-weight: 600;">Global Affiliate Network</span>
        </div>
        <h3 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Partnership Application Approved</h3>
        <p style="font-size: 14px; color: #2D3748; line-height: 1.6;">
          Dear ${fullName}, we are pleased to inform you that your application for the R3 Global Affiliate Network has been approved.
        </p>
        <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 16px; margin: 20px 0; font-family: monospace;">
          <div>Designated Referral Code: <strong>${referralCode}</strong></div>
        </div>
        <p style="font-size: 14px; color: #2D3748; line-height: 1.6;">
          Please complete your partnership account activation and security setup via the link below:
        </p>
        <div style="margin: 28px 0; text-align: center;">
          <a href="${activationUrl}" style="background-color: #0A192F; color: #FAF9F6; padding: 14px 28px; text-decoration: none; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px; display: inline-block;">
            Activate Partner Account
          </a>
        </div>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: `R3 Global Affiliate Network — Partnership Approved [${referralCode}]`,
    html
  });
}

/**
 * Event 7: Verified Conversion Notice
 */
export async function sendConversionRecordedNotice(params: {
  email: string;
  fullName: string;
  transactionRef: string;
  commissionEstimate: string;
}): Promise<SendEmailResult> {
  const { email, fullName, transactionRef, commissionEstimate } = params;

  const html = `
    <div style="font-family: sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h3 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Verified Referral Conversion</h3>
        <p style="font-size: 14px; color: #2D3748; line-height: 1.6;">
          Dear ${fullName}, a client transaction attributed to your partner code has been verified under reference <strong>${transactionRef}</strong>.
        </p>
        <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 16px; margin: 20px 0; font-family: monospace; color: #166534;">
          <div>Estimated Commission: <strong>${commissionEstimate}</strong></div>
        </div>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: email,
    subject: `R3 Global Affiliate Network — Verified Referral Sale [${transactionRef}]`,
    html
  });
}


/**
 * Event 7b: Affiliate Payout Confirmation
 */
export async function sendPayoutConfirmation(params: {
  email: string;
  fullName: string;
  payoutReference: string;
  amount: number;
  currency: string;
  paymentReference: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safePayoutRef = escapeHtml(params.payoutReference);
  const safePaymentRef = escapeHtml(params.paymentReference);
  const safeAmount = escapeHtml(`${params.currency} ${Number(params.amount).toFixed(2)}`);

  const html = `
    <div style="font-family:Arial,sans-serif;background:#FAF9F6;padding:32px 16px;color:#0A192F;">
      <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #E2DDD3;padding:32px;">
        <h2 style="font-family:Georgia,serif;">R3 CONTINGENCIES</h2>
        <h3>Affiliate Payout Processed</h3>
        <p>Dear ${safeName},</p>
        <p>Your R3 affiliate payout has been recorded as paid.</p>
        <p><strong>Payout reference:</strong> ${safePayoutRef}</p>
        <p><strong>Amount:</strong> ${safeAmount}</p>
        <p><strong>Payment reference:</strong> ${safePaymentRef}</p>
        <p style="font-size:12px;color:#64748b;margin-top:28px;">If you have questions about this payment, contact services@r3-konaffiliate.online.</p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Global Affiliate Network — Payout Processed [${params.payoutReference}]`,
    html
  });
}

/**
 * Event 8: Administrative Notice
 */
export async function sendAdministrativeNotification(params: {
  subject: string;
  details: string;
}): Promise<SendEmailResult> {
  const { subject, details } = params;
  const adminEmail = process.env.ADMIN_ALERT_EMAIL || 'services@r3-konaffiliate.online';

  const html = `
    <div style="font-family: monospace; padding: 24px; background: #f8fafc; color: #1e293b;">
      <h4 style="margin: 0 0 12px 0;">[R3 Admin Alert] ${subject}</h4>
      <pre style="background: #ffffff; padding: 16px; border: 1px solid #cbd5e1; white-space: pre-wrap;">${details}</pre>
    </div>
  `;

  return dispatchEmail({
    to: adminEmail,
    subject: `[R3 Admin Alert] ${subject}`,
    html
  });
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Event 9: Post-Approval Client Identity Verification Invitation
 */
export async function sendClientKycInvitation(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  verificationUrl: string;
  requiresActivation?: boolean;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeUrl = escapeHtml(params.verificationUrl);
  const actionLabel = params.requiresActivation
    ? 'Activate Account & Start Verification'
    : 'Sign In to Verification Portal';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <div style="border-bottom: 2px solid #0A192F; padding-bottom: 16px; margin-bottom: 24px;">
          <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0; font-size: 24px; letter-spacing: 0.5px;">R3 CONTINGENCIES</h2>
          <span style="font-size: 11px; color: #D4AF37; text-transform: uppercase; letter-spacing: 2px; font-weight: 600;">Client Compliance &amp; Identity Verification</span>
        </div>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeName},
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Your client registration under dossier reference <strong style="font-family: monospace; color: #0A192F;">${safeRef}</strong> has been reviewed and approved for onboarding progression.
        </p>

        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Before full verified client privileges can be granted, you are required to complete Identity Verification (KYC) inside the authenticated R3 Client Portal. Your registration approval and identity verification clearance are maintained separately for regulatory compliance.
        </p>

        <div style="text-align: center; margin: 32px 0;">
          <a href="${safeUrl}" style="background-color: #0A192F; color: #FAF9F6; padding: 14px 28px; text-decoration: none; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 600; display: inline-block; border: 1px solid #1A2E4C;">
            ${actionLabel}
          </a>
        </div>

        <p style="font-size: 12px; line-height: 1.5; color: #718096;">
          Please never send identity documents or tax identifiers by email. Submit all verification materials strictly through the authenticated portal:<br/>
          <span style="font-family: monospace; word-break: break-all; color: #4A5568;">${safeUrl}</span>
        </p>

        <div style="border-top: 1px solid #E2DDD3; margin-top: 32px; padding-top: 20px; font-size: 11px; color: #718096; line-height: 1.5;">
          <p style="margin: 0;">R3 Contingencies Compliance Secretariat · Global Client Governance</p>
          <p style="margin: 4px 0 0 0;">Confidential Inquiries: services@r3-konaffiliate.online | +1(931)366-0615</p>
        </div>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Contingencies — Action Required: Identity Verification Invitation [${params.referenceNumber}]`,
    html
  });
}

/**
 * Event 10: Identity Verification Submission Confirmation
 */
export async function sendClientKycSubmissionConfirmation(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  submittedAt: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeDate = escapeHtml(new Date(params.submittedAt).toUTCString());

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Identity Verification Received</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeName},
        </p>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Your identity verification submission for dossier <strong style="font-family: monospace;">${safeRef}</strong> has been received on ${safeDate} and placed <strong>Under Review</strong> by the R3 Compliance Desk.
        </p>
        <p style="font-size: 13px; line-height: 1.6; color: #4A5568;">
          You will receive an email notification as soon as a compliance officer completes the review or if any clarification is required.
        </p>
        <p style="font-size: 11px; color: #718096; margin-top: 28px;">
          R3 Contingencies Compliance Secretariat · services@r3-konaffiliate.online
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Contingencies — Identity Verification Under Review [${params.referenceNumber}]`,
    html
  });
}

/**
 * Event 11: Identity Verification Additional Information Requested (Action Required)
 */
export async function sendClientKycActionRequired(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  instructions: string;
  verificationUrl: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeInstructions = escapeHtml(params.instructions);
  const safeUrl = escapeHtml(params.verificationUrl);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Additional Verification Information Required</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeName},
        </p>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Following review of your identity verification submission for dossier <strong style="font-family: monospace;">${safeRef}</strong>, our compliance officer requires additional clarification or updated documentation:
        </p>
        <div style="background-color: #FFFBEB; border: 1px solid #FCD34D; padding: 16px; margin: 20px 0; font-size: 13px; color: #78350F; line-height: 1.5;">
          ${safeInstructions}
        </div>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${safeUrl}" style="background-color: #0A192F; color: #FAF9F6; padding: 12px 26px; text-decoration: none; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; font-weight: 600; display: inline-block;">
            Update Verification Submission
          </a>
        </div>
        <p style="font-size: 11px; color: #718096;">
          R3 Contingencies Compliance Secretariat · services@r3-konaffiliate.online
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Contingencies — Additional Information Required for Verification [${params.referenceNumber}]`,
    html
  });
}

/**
 * Event 12: Identity Verification Approved
 */
export async function sendClientKycApproved(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  portalUrl: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeUrl = escapeHtml(params.portalUrl);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Identity Verification Approved</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeName},
        </p>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Your identity verification for dossier <strong style="font-family: monospace;">${safeRef}</strong> has been formally approved by the R3 Compliance Desk. Your Client Portal profile now reflects full verified status.
        </p>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${safeUrl}" style="background-color: #0A192F; color: #FAF9F6; padding: 12px 26px; text-decoration: none; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; font-weight: 600; display: inline-block;">
            Open Client Portal
          </a>
        </div>
        <p style="font-size: 11px; color: #718096;">
          R3 Contingencies Compliance Secretariat · services@r3-konaffiliate.online
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Contingencies — Identity Verification Approved [${params.referenceNumber}]`,
    html
  });
}

/**
 * Event 13: Identity Verification Rejected
 */
export async function sendClientKycRejected(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  reason: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeReason = escapeHtml(params.reason);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #FAF9F6; padding: 40px 20px; color: #0A192F;">
      <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #E2DDD3; padding: 36px;">
        <h2 style="font-family: Georgia, serif; color: #0A192F; margin: 0 0 12px 0;">Identity Verification Decision Notice</h2>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Dear ${safeName},
        </p>
        <p style="font-size: 14px; line-height: 1.6; color: #2D3748;">
          Following compliance review of your identity verification submission for dossier <strong style="font-family: monospace;">${safeRef}</strong>, we are unable to approve the verification at this time.
        </p>
        <div style="background-color: #FEF2F2; border: 1px solid #FECACA; padding: 16px; margin: 20px 0; font-size: 13px; color: #7F1D1D; line-height: 1.5;">
          Decision Notice: ${safeReason}
        </div>
        <p style="font-size: 12px; color: #4A5568; line-height: 1.6;">
          For compliance review inquiries or data governance requests, contact <a href="mailto:services@r3-konaffiliate.online" style="color: #0A192F;">services@r3-konaffiliate.online</a>.
        </p>
      </div>
    </div>
  `;

  return dispatchEmail({
    to: params.email,
    subject: `R3 Contingencies — Identity Verification Decision [${params.referenceNumber}]`,
    html
  });
}



/** Event: Affiliate KYC request (separate from account activation). */
export async function sendAffiliateKycInvitation(params: {
  email: string;
  fullName: string;
  referenceNumber: string;
  verificationUrl: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.fullName);
  const safeRef = escapeHtml(params.referenceNumber);
  const safeUrl = escapeHtml(params.verificationUrl);
  const html = `
    <div style="font-family:Arial,sans-serif;background:#FAF9F6;padding:32px 16px;color:#0A192F;">
      <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #E2DDD3;padding:32px;">
        <h2 style="font-family:Georgia,serif;">R3 CONTINGENCIES</h2>
        <h3>Affiliate Identity Verification Required</h3>
        <p>Dear ${safeName},</p>
        <p>Your affiliate partnership application (${safeRef}) has been approved. To complete compliance onboarding, please submit your identity verification and supporting documents.</p>
        <p>This request is separate from your affiliate account activation. Sign in to your Affiliate Partner Dashboard to complete KYC.</p>
        <div style="text-align:center;margin:28px 0;">
          <a href="${safeUrl}" style="display:inline-block;background:#0A192F;color:#FAF9F6;padding:14px 26px;text-decoration:none;font-weight:600;">Open Affiliate KYC</a>
        </div>
        <p style="font-size:12px;color:#64748b;">If you have questions, contact services@r3-konaffiliate.online.</p>
      </div>
    </div>`;
  return dispatchEmail({to:params.email,subject:`R3 Affiliate Partnership — KYC Required [${params.referenceNumber}]`,html});
}
