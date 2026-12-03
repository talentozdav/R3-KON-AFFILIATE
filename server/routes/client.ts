import { Router, Request, Response } from 'express';
import {
  insertClientRegistration,
  getClientRegistrations,
  getClientRegistrationByEmail,
  updateClientRegistrationInvitation,
  insertClientInquiry,
  getClientInquiries,
  backfillClientInquiryClientId,
  getAffiliateByCode,
  createReferralLead,
  recordAuditLog,
  signInWithSupabasePassword,
  supabaseAdmin,
  getSupabaseAdmin,
  getSupabaseConfigStatus,
  isProduction,
  resolveAppOrigin,
  createClientActivationToken,
  verifyClientActivationToken
} from '../supabase.js';
import {
  sendClientAccountInvitation,
  sendClientActivationConfirmation,
  sendClientRegistrationConfirmation
} from '../services/mailer.js';
import { AuthenticatedRequest, requireAuth, requireRoles } from '../middleware/auth.js';
import { validateInternationalPhone, isValidEmail } from '../utils/validation.js';
import { backfillKycUserId, getClientOwnKycState } from '../services/kyc.js';

export const clientRouter = Router();

/**
 * 1. POST /api/client/register
 * Public client registration gateway with strict input validation,
 * CRM persistence in client_registrations + linked client_inquiries,
 * affiliate lead attribution, and transactional invitation dispatch.
 */
clientRouter.post('/register', async (req: Request, res: Response) => {
  try {
    const {
      fullName,
      email,
      phone,
      company,
      country,
      serviceCategory,
      requirementsBrief,
      referralCode
    } = req.body;

    // Validation
    const errors: Record<string, string> = {};

    if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
      errors.fullName = 'Full legal name is required.';
    }

    if (!email || typeof email !== 'string' || !isValidEmail(email)) {
      errors.email = 'Valid business or personal email is required.';
    }

    if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
      const phoneCheck = validateInternationalPhone(String(phone));
      if (!phoneCheck.valid) {
        errors.phone = phoneCheck.error || 'Valid international telephone number with country code is required.';
      }
    }

    if (!country || typeof country !== 'string' || country.trim().length < 2) {
      errors.country = 'Country or primary jurisdiction is required.';
    }

    if (!serviceCategory || typeof serviceCategory !== 'string' || serviceCategory.trim().length < 2) {
      errors.serviceCategory = 'Service interest category is required.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        error: 'Validation failed',
        details: errors
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Check for existing active registration in persistent storage
    const duplicate = await getClientRegistrationByEmail(normalizedEmail);
    if (duplicate) {
      return res.status(409).json({
        error: 'Duplicate Registration',
        message: 'A client profile or active registration already exists for this email address.',
        referenceNumber: duplicate.referenceNumber
      });
    }

    // 1. Save permanently to Supabase CRM (public.client_registrations ONLY — never affiliate_applications)
    const registration = await insertClientRegistration({
      fullName: fullName.trim(),
      email: normalizedEmail,
      phone: phone ? String(phone).trim() : undefined,
      company: company ? String(company).trim() : undefined,
      country: country.trim(),
      serviceCategory: serviceCategory.trim(),
      requirementsBrief: requirementsBrief ? String(requirementsBrief).trim() : undefined,
      referralCode: referralCode ? String(referralCode).trim().toUpperCase() : undefined
    });

    // 2. Create associated CRM record in public.client_inquiries linked via registration_id
    let linkedInquiry: { id: string; referenceNumber: string };
    try {
      linkedInquiry = await insertClientInquiry({
        registrationId: registration.id,
        clientName: fullName.trim(),
        email: normalizedEmail,
        phone: phone ? String(phone).trim() : undefined,
        organization: company ? String(company).trim() : undefined,
        country: country.trim(),
        serviceInterest: serviceCategory.trim(),
        briefSummary: requirementsBrief ? String(requirementsBrief).trim() : undefined,
        priority: 'high'
      });
    } catch (inqErr: any) {
      if (supabaseAdmin) {
        await supabaseAdmin
          .from('client_registrations')
          .delete()
          .eq('id', registration.id)
          .then(
            () => undefined,
            () => undefined
          );
      }
      throw new Error(inqErr.message || 'Failed to persist linked client inquiry record.');
    }

    // 3. If attributed via affiliate referral code, preserve lead in permanent affiliate tracking
    if (referralCode && typeof referralCode === 'string' && referralCode.trim()) {
      try {
        const cleanCode = referralCode.trim().toUpperCase();
        const affiliate = await getAffiliateByCode(cleanCode);
        if (affiliate && affiliate.status === 'active') {
          const maskedClient = company
            ? `${String(company).trim()} (${country.trim()})`
            : `Private Principal (${country.trim()})`;

          const leadRecord = await createReferralLead({
            affiliateId: affiliate.id,
            referralCode: cleanCode,
            clientIdentifier: maskedClient,
            clientType: company ? 'Corporate' : 'Individual',
            region: country.trim(),
            serviceCategory: serviceCategory.trim(),
            notes: `Client registration [${registration.referenceNumber}]. Retainer category: ${serviceCategory.trim()}`
          });

          await recordAuditLog(
            'system',
            'super_admin',
            'LEAD_ATTRIBUTED',
            'referral_leads',
            leadRecord.id,
            `Client registration ${registration.referenceNumber} attributed to affiliate ${affiliate.affiliateNumber}`,
            req.ip
          ).catch(err => console.warn('[R3 Client Register] Lead audit notice:', err.message));
        }
      } catch (attErr: any) {
        console.warn('[R3 Client Register] Lead attribution notice:', attErr.message);
      }
    }

    // 4. Send a registration receipt only. Account activation is intentionally
    // deferred until an authorised R3 reviewer approves this registration.
    let emailSent = false;
    let emailError: string | undefined;
    try {
      const emailResult = await sendClientRegistrationConfirmation({
        email: normalizedEmail,
        fullName: fullName.trim(),
        referenceNumber: registration.referenceNumber
      });
      emailSent = emailResult.success;
      emailError = emailResult.error;
    } catch (mailErr: any) {
      emailError = mailErr.message;
      console.warn('[R3 Client Register] Confirmation email warning:', mailErr.message);
    }

    res.status(201).json({
      success: true,
      registrationSaved: true,
      referenceNumber: registration.referenceNumber,
      registrationId: registration.id,
      inquiryId: linkedInquiry.id,
      inquiryReferenceNumber: linkedInquiry.referenceNumber,
      client: {
        id: registration.id,
        referenceNumber: registration.referenceNumber,
        fullName: fullName.trim(),
        email: normalizedEmail
      },
      emailSent,
      emailStatus: emailSent ? 'sent' : 'failed',
      message: emailSent
        ? 'Your client registration has been received. R3 will review it and email your account activation link immediately after approval.'
        : 'Your client registration has been saved. The confirmation email could not be sent; R3 will still review your application and you can request a status update using your reference number.'
    });
  } catch (err: any) {
    console.error('[R3 Client Register Error]:', err);
    res.status(500).json({
      error: 'Registration Failed',
      message: err.message || 'An unexpected error occurred while processing your client registration.'
    });
  }
});

/**
 * 2. POST /api/client/activate
 * Client completes account creation by presenting a verified invitation token
 * (or Supabase invite session JWT) and setting their security password.
 * Public requests without a valid invitation token are rejected and cannot overwrite existing users.
 */
clientRouter.post('/activate', async (req: Request, res: Response) => {
  const { email, password, referenceNumber, token, accessToken } = req.body;

  if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters in length.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    // Verify a valid, non-declined, unactivated client registration exists
    const registration = await getClientRegistrationByEmail(normalizedEmail);
    if (!registration) {
      return res.status(404).json({
        error: 'Registration Not Found',
        message: 'No active client registration was found for this email address.'
      });
    }

    if (registration.status !== 'APPROVED') {
      return res.status(403).json({
        error: 'Registration Not Approved',
        message: 'Your client registration must be approved by R3 before you can activate your account. Your activation link will be sent after approval.'
      });
    }

    if (
      referenceNumber &&
      typeof referenceNumber === 'string' &&
      referenceNumber.trim().toUpperCase() !== registration.referenceNumber.toUpperCase()
    ) {
      return res.status(400).json({
        error: 'Reference Mismatch',
        message: 'The supplied registration reference number does not match this email address.'
      });
    }

    if (registration.invitationStatus === 'accepted' || registration.accountActivatedAt) {
      return res.status(409).json({
        error: 'Account Already Activated',
        message: 'This client portal account has already been activated. Please sign in or request password recovery.'
      });
    }

    if (registration.invitationStatus === 'expired') {
      return res.status(410).json({
        error: 'Invitation Expired',
        message: 'This invitation has expired. Please contact the R3 Secretariat to reissue your portal invitation.'
      });
    }

    // Verify invitation proof: either our HMAC-signed registration token OR a Supabase Auth invite JWT
    let verifiedViaToken = false;
    let verifiedViaSupabaseInviteJwt = false;
    let verifiedAuthUserId: string | undefined;
    let tokenFailureReason = 'A valid invitation token is required to activate a client account.';

    if (typeof token === 'string' && token.trim()) {
      const check = verifyClientActivationToken(token.trim(), {
        registrationId: registration.id,
        referenceNumber: registration.referenceNumber,
        email: normalizedEmail
      });
      if (check.valid) {
        verifiedViaToken = true;
      } else if (check.reason) {
        tokenFailureReason = check.reason;
      }
    }

    if (!verifiedViaToken && supabaseAdmin) {
      const authHeader = req.headers.authorization;
      const candidateJwt =
        (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
        (typeof accessToken === 'string' ? accessToken.trim() : '');

      if (candidateJwt) {
        const { data: userRes, error: jwtErr } = await supabaseAdmin.auth.getUser(candidateJwt);
        const jwtUser = userRes?.user;
        if (!jwtErr && jwtUser && jwtUser.email?.toLowerCase() === normalizedEmail) {
          const boundRegId = jwtUser.user_metadata?.registration_id;
          if (!boundRegId || boundRegId === registration.id) {
            verifiedViaSupabaseInviteJwt = true;
            verifiedAuthUserId = jwtUser.id;
          } else {
            tokenFailureReason = 'Invitation session does not match this registration record.';
          }
        } else {
          tokenFailureReason = 'Supabase invitation session token is invalid or expired.';
        }
      }
    }

    if (!verifiedViaToken && !verifiedViaSupabaseInviteJwt) {
      return res.status(401).json({
        error: 'Invalid or Missing Invitation Token',
        message: `${tokenFailureReason} Please open the official activation link sent to your registered email address.`
      });
    }

    if (supabaseAdmin) {
      const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers();
      if (listErr) {
        throw new Error(`Auth lookup error: ${listErr.message}`);
      }

      const existing = listData?.users?.find(u => u.email?.toLowerCase() === normalizedEmail);
      let userId = existing?.id;

      if (existing) {
        const { data: existingProfile } = await supabaseAdmin
          .from('profiles')
          .select('role')
          .eq('id', existing.id)
          .maybeSingle();

        const protectedRoles = ['super_admin', 'affiliate_manager', 'finance_manager', 'compliance_officer'];
        if (existingProfile && protectedRoles.includes(existingProfile.role)) {
          return res.status(403).json({
            error: 'Account Conflict',
            message: 'This email address belongs to an R3 staff account and cannot be activated through client onboarding.'
          });
        }

        const { data: existingClientProfile } = await supabaseAdmin
          .from('client_profiles')
          .select('id,status')
          .eq('id', existing.id)
          .maybeSingle();

        const isExistingMember = Boolean(existingClientProfile) || existingProfile?.role === 'affiliate';
        if (isExistingMember) {
          // A verified affiliate or existing client may add the client membership to
          // the same Auth identity. Their existing password is never overwritten.
          const existingLogin = await signInWithSupabasePassword(normalizedEmail, password);
          if (existingLogin?.error || !existingLogin?.data?.user) {
            return res.status(401).json({
              error: 'Existing Account Authentication Required',
              message: 'This email already has an R3 portal account. Enter your existing password to add client membership to that same account.'
            });
          }
        } else {
          const alreadyActiveUser =
            Boolean(existing.last_sign_in_at) ||
            (Boolean(existing.email_confirmed_at) &&
              existing.user_metadata?.registration_id !== registration.id &&
              !verifiedViaSupabaseInviteJwt);

          if (alreadyActiveUser) {
            return res.status(409).json({
              error: 'Account Conflict',
              message: 'An authenticated account already exists for this email address. Use its existing password or contact R3 support.'
            });
          }

          const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
            password,
            email_confirm: true,
            user_metadata: {
              role: 'client',
              full_name: registration.fullName,
              registration_id: registration.id
            }
          });
          if (updErr) {
            throw new Error(`Failed to activate client credentials: ${updErr.message}`);
          }
        }

        const { data: authIdentity } = await supabaseAdmin.auth.admin.getUserById(existing.id);
        const { error: personaErr } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
          app_metadata: { ...(authIdentity?.user?.app_metadata || {}), r3_active_role: 'client' }
        });
        if (personaErr) {
          throw new Error(`Failed to select client portal membership: ${personaErr.message}`);
        }
      } else {
        const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
          email: normalizedEmail,
          password,
          email_confirm: true,
          user_metadata: {
            role: 'client',
            full_name: registration.fullName,
            registration_id: registration.id
          }
        });

        if (authErr || !authData?.user) {
          return res.status(400).json({ error: authErr?.message || 'Failed to create client user.' });
        }
        userId = authData.user.id;
      }

      if (!userId) {
        throw new Error('Unable to establish client user ID.');
      }

      // 2. Upsert client profile
      const { error: cpErr } = await supabaseAdmin.from('client_profiles').upsert({
        id: userId,
        email: normalizedEmail,
        full_name: req.body.fullName?.trim() || registration.fullName || 'Client Member',
        membership_tier: 'Executive Contingency Retainer',
        status: 'active'
      });
      if (cpErr) {
        throw new Error(`Database error saving client profile: ${cpErr.message}`);
      }

      // 3. Update activation tracking in client_registrations WITHOUT bypassing admin approval status
      const { error: regUpdErr } = await supabaseAdmin
        .from('client_registrations')
        .update({
          invitation_status: 'accepted',
          account_activated_at: new Date().toISOString(),
          user_id: userId
        })
        .eq('id', registration.id);
      if (regUpdErr) {
        throw new Error(`Database error updating registration activation status: ${regUpdErr.message}`);
      }

      // 4. Link pre-activation client_inquiries and any initialized KYC record to new client userId
      await backfillClientInquiryClientId(registration.id, userId).catch(err =>
        console.warn('[R3 Client Activate] Inquiry backfill notice:', err.message)
      );
      await backfillKycUserId(registration.id, userId).catch(err =>
        console.warn('[R3 Client Activate] KYC user backfill notice:', err.message)
      );

      // 5. Send confirmation email safely
      sendClientActivationConfirmation({
        email: normalizedEmail,
        fullName: req.body.fullName?.trim() || registration.fullName || 'Valued Client'
      }).catch(err => console.warn('[R3 Client Activate] Confirmation email notice:', err.message));

      // 6. Generate authentic Supabase Auth session token
      const signInResult = await signInWithSupabasePassword(normalizedEmail, password);
      const sessionToken = signInResult?.data?.session?.access_token;
      if (!sessionToken) {
        return res.status(500).json({
          error: 'Session Issuance Failed',
          message: 'Client account activated, but session token could not be issued. Please sign in.'
        });
      }

      return res.json({
        success: true,
        message: 'Client account activated successfully. You may now access the Client Portal.',
        token: sessionToken
      });
    }

    if (isProduction) {
      return res.status(500).json({
        error: 'Database Error',
        message: 'Database service unavailable in production. Cannot activate account.'
      });
    }

    // Local in-memory fallback for development/test fixtures
    await updateClientRegistrationInvitation(registration.id, 'accepted');
    await backfillClientInquiryClientId(registration.id, registration.id);
    await backfillKycUserId(registration.id, registration.id);
    res.json({
      success: true,
      message: 'Account activated successfully (development test mode).',
      token: normalizedEmail
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Activation failed', message: err.message });
  }
});

/**
 * 3. POST /api/client/login
 * Client login with email and password
 */
clientRouter.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;

  if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    if (supabaseAdmin) {
      const signInResult = await signInWithSupabasePassword(normalizedEmail, password);
      if (!signInResult) {
        return res.status(500).json({
          error: 'Authentication Unavailable',
          message: 'Authentication service client could not be initialized.'
        });
      }

      const { data, error } = signInResult;

      if (error || !data?.user || !data?.session?.access_token) {
        return res.status(401).json({
          error: 'Authentication failed',
          message: error?.message || 'Invalid credentials.'
        });
      }

      // Fetch client profile from database
      const { data: clientProfile, error: cpErr } = await supabaseAdmin
        .from('client_profiles')
        .select('*')
        .eq('id', data.user.id)
        .maybeSingle();

      if (cpErr) {
        return res.status(500).json({ error: 'Database error verifying client profile', message: cpErr.message });
      }

      if (!clientProfile || clientProfile.status !== 'active') {
        return res.status(403).json({
          error: 'Client Profile Required',
          message: 'This account does not have an active client profile.'
        });
      }

      return res.json({
        success: true,
        token: data.session.access_token,
        user: {
          id: data.user.id,
          email: data.user.email,
          fullName: clientProfile.full_name || 'Client Member',
          role: 'client',
          status: clientProfile.status,
          membershipTier: clientProfile.membership_tier || 'Executive Contingency Retainer'
        }
      });
    }

    if (isProduction) {
      const supaStatus = getSupabaseConfigStatus();
      const missing: string[] = [];
      if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL');
      if (
        !process.env.SUPABASE_SECRET_KEY &&
        !process.env.SUPABASE_SERVICE_ROLE_KEY &&
        !process.env.SUPABASE_SERVICE_KEY &&
        !process.env.SUPABASE_SERVICE_ROLE
      ) {
        missing.push('SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)');
      }
      return res.status(500).json({
        error: 'Authentication Unavailable',
        message: 'Authentication service not initialized in production.',
        configError: supaStatus.configError || 'Supabase service credentials are missing or unconfigured in production environment.',
        details: {
          projectRef: supaStatus.projectRef || 'mxzjanjdwnhonqensnsw',
          missingVariables: missing,
          hint: 'Configure SUPABASE_URL (https://mxzjanjdwnhonqensnsw.supabase.co) and SUPABASE_SECRET_KEY in Vercel Project Settings > Environment Variables for the Production environment, then redeploy.'
        }
      });
    }

    // Local fallback for dev test fixtures without Supabase configured
    res.json({
      success: true,
      token: normalizedEmail,
      user: {
        id: `clt_dev_${Date.now()}`,
        email: normalizedEmail,
        fullName: 'Client Member (Dev)',
        role: 'client',
        status: 'active',
        membershipTier: 'Executive Contingency Retainer'
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Login failed', message: err.message });
  }
});

/**
 * 4. GET /api/client/me
 * Authenticated client profile and active inquiries
 */
clientRouter.get('/me', requireAuth, requireRoles('client', 'super_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const [inquiries, kycState] = await Promise.all([
      getClientInquiries(user.id),
      getClientOwnKycState(user).catch(() => null)
    ]);

    res.json({
      authenticated: true,
      client: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: 'client',
        membershipTier: user.membershipTier || 'Executive Contingency Retainer',
        registrationStatus: kycState?.registrationStatus || 'PENDING',
        verificationStatus: kycState?.verificationStatus || 'not_started',
        inquiries
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch client dossier', message: err.message });
  }
});

/**
 * 5. POST /api/client/inquiries
 * Submits an operational brief or confidential advisory request
 */
clientRouter.post('/inquiries', requireAuth, requireRoles('client', 'super_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const { serviceInterest, briefSummary, priority, country } = req.body;

  if (!serviceInterest || typeof serviceInterest !== 'string' || serviceInterest.trim().length < 2) {
    return res.status(400).json({ error: 'Service interest category is required.' });
  }

  if (briefSummary !== undefined && (typeof briefSummary !== 'string' || briefSummary.trim().length < 5)) {
    return res.status(400).json({ error: 'Brief summary must be at least 5 characters when provided.' });
  }

  try {
    const registration = await getClientRegistrationByEmail(user.email);
    const inquiry = await insertClientInquiry({
      clientId: user.id,
      registrationId: registration?.id,
      clientName: user.fullName,
      email: user.email,
      country:
        country && typeof country === 'string' && country.trim()
          ? country.trim()
          : registration?.country || 'International',
      serviceInterest: serviceInterest.trim(),
      briefSummary: briefSummary ? briefSummary.trim() : undefined,
      priority: priority || 'high'
    });

    res.status(201).json({
      success: true,
      inquiryId: inquiry.id,
      registrationId: registration?.id || null,
      referenceNumber: inquiry.referenceNumber,
      message: 'Inquiry logged confidentially under strict non-disclosure protocol.'
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to record brief', message: err.message });
  }
});

/**
 * 6. GET /api/client/inquiries
 * Lists all advisory briefs submitted by the authenticated client
 */
clientRouter.get('/inquiries', requireAuth, requireRoles('client', 'super_admin'), async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const inquiries = await getClientInquiries(user.id);
    res.json({ inquiries });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch inquiries', message: err.message });
  }
});
