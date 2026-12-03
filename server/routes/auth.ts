import { Router, Response } from 'express';
import {
  supabaseAdmin,
  getSupabaseAdmin,
  getSupabaseConfigStatus,
  signInWithSupabasePassword,
  isProduction,
  getAffiliateById,
  getAffiliateByUserId,
  getAffiliateByEmail,
  getAffiliateApplicationByRef,
  createAffiliate,
  generateUniqueReferralCode,
  mapAffiliateRow,
  recordAuditLog,
  resolveAppOrigin,
  verifyAffiliateActivationToken
} from '../supabase.js';
import { db as memoryDb, hashPassword, verifyPassword } from '../db.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { sendPasswordResetEmail } from '../services/mailer.js';

export const authRouter = Router();

// In-memory sliding window rate limiter for login
const loginAttempts: Map<string, { count: number; firstAttempt: number }> = new Map();
const RATE_LIMIT_WINDOW = 15 * 60 * 1000; // 15 minutes
const MAX_ATTEMPTS = 5;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return true;
  }
  if (now - record.firstAttempt > RATE_LIMIT_WINDOW) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return true;
  }
  record.count += 1;
  return record.count <= MAX_ATTEMPTS;
}

// 1. Get current session profile
authRouter.get('/me', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) {
    return res.json({ authenticated: false, user: null });
  }

  let affiliateData = null;
  if ((req.user.role === 'affiliate' || req.user.roles?.includes('affiliate')) && req.user.affiliateId) {
    affiliateData = await getAffiliateById(req.user.affiliateId);
  }

  res.json({
    authenticated: true,
    user: {
      id: req.user.id,
      email: req.user.email,
      fullName: req.user.fullName,
      role: req.user.role,
      roles: req.user.roles || [req.user.role],
      status: req.user.status,
      affiliate: affiliateData,
      clientId: req.user.clientId,
      membershipTier: req.user.membershipTier
    }
  });
});

// 2. Authenticate via credentials
authRouter.post('/login', async (req: AuthenticatedRequest, res: Response) => {
  const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';

  if (!checkRateLimit(ip)) {
    return res.status(429).json({
      error: 'Too Many Requests',
      message: 'Maximum login attempts exceeded. Please try again after 15 minutes.'
    });
  }

  const { email, password, referenceNumber } = req.body;

  if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Valid email address and password are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. Authenticate through Supabase Auth
  if (supabaseAdmin) {
    try {
      const signInResult = await signInWithSupabasePassword(normalizedEmail, password);
      if (!signInResult) {
        return res.status(500).json({
          error: 'Authentication Unavailable',
          message: 'Supabase authentication client could not be initialized.'
        });
      }

      const { data, error } = signInResult;

      if (!error && data?.user && data?.session?.access_token) {
        const [profileResult, clientResult, affiliateResult, membershipsResult] = await Promise.all([
          supabaseAdmin.from('profiles').select('*').eq('id', data.user.id).maybeSingle(),
          supabaseAdmin.from('client_profiles').select('*').eq('id', data.user.id).maybeSingle(),
          supabaseAdmin.from('affiliates').select('*').eq('user_id', data.user.id).maybeSingle(),
          supabaseAdmin.from('account_role_memberships').select('role,status').eq('user_id', data.user.id).eq('status', 'active')
        ]);

        if (profileResult.error || clientResult.error || affiliateResult.error || membershipsResult.error) {
          const message = profileResult.error?.message || clientResult.error?.message || affiliateResult.error?.message || membershipsResult.error?.message;
          return res.status(500).json({ error: 'Database error verifying account memberships', message });
        }

        const profile = profileResult.data;
        const clientProfile = clientResult.data;
        const affiliateRow = affiliateResult.data;
        const roles = new Set<string>((membershipsResult.data || []).map((m: any) => m.role));
        const staffRoles = ['super_admin', 'affiliate_manager', 'finance_manager', 'compliance_officer'];
        if (profile?.role && staffRoles.includes(profile.role) && profile.status === 'active') roles.add(profile.role);
        if (clientProfile?.status === 'active') roles.add('client');
        if (affiliateRow?.status === 'active') roles.add('affiliate');
        if (clientProfile?.status !== 'active') roles.delete('client');
        if (affiliateRow?.status !== 'active') roles.delete('affiliate');

        let role: string | null = profile && staffRoles.includes(profile.role) ? profile.role : null;

        if (!role) {
          if (!referenceNumber || typeof referenceNumber !== 'string' || !referenceNumber.trim()) {
            return res.status(400).json({
              error: 'Reference Number Required',
              message: 'Enter the client or affiliate reference number associated with this email address.'
            });
          }

          const cleanRef = referenceNumber.trim().toUpperCase();
          const { data: clientRegistration, error: clientRefErr } = await supabaseAdmin
            .from('client_registrations')
            .select('id,reference_number')
            .ilike('email', normalizedEmail)
            .eq('reference_number', cleanRef)
            .maybeSingle();
          if (clientRefErr) {
            return res.status(500).json({ error: 'Unable to verify client reference', message: clientRefErr.message });
          }

          const { data: affiliateApplication, error: affiliateRefErr } = await supabaseAdmin
            .from('affiliate_applications')
            .select('id,reference_number,activated_affiliate_id')
            .ilike('email', normalizedEmail)
            .eq('reference_number', cleanRef)
            .eq('status', 'APPROVED')
            .maybeSingle();
          if (affiliateRefErr) {
            return res.status(500).json({ error: 'Unable to verify affiliate reference', message: affiliateRefErr.message });
          }

          if (clientRegistration && clientProfile) {
            role = 'client';
          } else if (affiliateApplication && affiliateRow && affiliateApplication.activated_affiliate_id === affiliateRow.id) {
            role = 'affiliate';
          } else {
            return res.status(401).json({
              error: 'Reference Number Mismatch',
              message: 'The reference number does not match an approved client or activated affiliate account for this email.'
            });
          }
        }

        const activeProfile = role === 'client' ? clientProfile : profile;
        if (!roles.has(role) || !activeProfile || activeProfile.status !== 'active') {
          return res.status(403).json({
            error: 'Account Inactive or Unprovisioned',
            message: 'No active portal membership is assigned to this account.'
          });
        }

        // Store the selected portal persona in trusted app_metadata. Membership authorization
        // is still checked from database records on every request.
        const { error: personaUpdateError } = await supabaseAdmin.auth.admin.updateUserById(data.user.id, {
          app_metadata: { ...(data.user.app_metadata || {}), r3_active_role: role }
        });
        if (personaUpdateError) {
          return res.status(500).json({
            error: 'Unable to select portal membership',
            message: personaUpdateError.message
          });
        }
        const refreshedSignIn = await signInWithSupabasePassword(normalizedEmail, password);
        const sessionToken = refreshedSignIn?.data?.session?.access_token || data.session.access_token;

        const affiliateData = affiliateRow ? mapAffiliateRow(affiliateRow) : null;
        await recordAuditLog(
          normalizedEmail,
          role,
          'USER_LOGIN',
          'auth',
          data.user.id,
          `Authenticated via Supabase Auth. Active role: ${role}; memberships: ${Array.from(roles).join(', ')}`,
          ip
        ).catch(err => console.warn('[R3 Auth] Audit log notice:', err.message));

        return res.json({
          success: true,
          token: sessionToken,
          user: {
            id: data.user.id,
            email: data.user.email,
            fullName: clientProfile?.full_name || profile?.full_name || data.user.email,
            role,
            roles: Array.from(roles),
            status: activeProfile.status,
            affiliate: affiliateData,
            affiliateId: affiliateRow?.id,
            clientId: clientProfile?.id,
            membershipTier: clientProfile?.membership_tier
          }
        });
      }

      return res.status(401).json({
        error: 'Authentication failed',
        message: error?.message || 'Invalid credentials.'
      });
    } catch (err: any) {
      return res.status(500).json({ error: 'Authentication service error', message: err.message });
    }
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
      message: 'Server-side Supabase authentication is not configured in production.',
      configError: supaStatus.configError || 'Supabase service credentials are missing or unconfigured in production environment.',
      details: {
        projectRef: supaStatus.projectRef || 'mxzjanjdwnhonqensnsw',
        missingVariables: missing,
        hint: 'Configure SUPABASE_URL (https://mxzjanjdwnhonqensnsw.supabase.co) and SUPABASE_SECRET_KEY in Vercel Project Settings > Environment Variables for the Production environment, then redeploy.'
      }
    });
  }

  // Non-production test fallback when Supabase is not configured
  const memUser = memoryDb.users.find(u => u.email.toLowerCase() === normalizedEmail);
  if (memUser && memUser.status === 'active') {
    if (memUser.passwordHash && memUser.passwordSalt) {
      const ok = verifyPassword(password, memUser.passwordHash, memUser.passwordSalt);
      if (!ok) {
        return res.status(401).json({
          error: 'Invalid credentials',
          message: 'The email or password provided is incorrect.'
        });
      }
    }
    const aff = memUser.role === 'affiliate' ? memoryDb.affiliates.find(a => a.email.toLowerCase() === normalizedEmail) : null;
    return res.json({
      success: true,
      token: memUser.email,
      user: {
        id: memUser.id,
        email: memUser.email,
        fullName: memUser.fullName,
        role: memUser.role,
        status: memUser.status,
        affiliate: aff || undefined
      }
    });
  }

  res.status(401).json({
    error: 'Invalid credentials',
    message: 'The email or password provided is incorrect.'
  });
});

// 3. Partner Account Activation (Approved Applicants activate account & set password)
authRouter.post('/activate', async (req: AuthenticatedRequest, res: Response) => {
  const { email, referenceNumber, password, token: activationToken } = req.body;

  if (!email || typeof email !== 'string' || !referenceNumber || typeof referenceNumber !== 'string' || !password) {
    return res.status(400).json({ error: 'Email, application reference number, and new password are required.' });
  }

  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters in length.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const cleanRef = referenceNumber.trim().toUpperCase();

  try {
    const application = await getAffiliateApplicationByRef(cleanRef, normalizedEmail);

    if (!application) {
      return res.status(404).json({
        error: 'Application not found',
        message: 'No application matching this email and reference number was located in the registry.'
      });
    }

    if (application.status !== 'APPROVED') {
      return res.status(400).json({
        error: 'Application not approved',
        message: `Your application is currently in '${application.status}' status. Only approved applications can be activated.`
      });
    }

    const tokenCheck = verifyAffiliateActivationToken(String(activationToken || ''), {
      applicationId: application.id,
      referenceNumber: application.referenceNumber,
      email: normalizedEmail
    });
    if (!tokenCheck.valid) {
      return res.status(401).json({
        error: 'Invalid Activation Link',
        message: tokenCheck.reason || 'Open the latest activation link sent to your registered email address.'
      });
    }

    if (application.activatedAffiliateId || (await getAffiliateByEmail(normalizedEmail))) {
      return res.status(409).json({
        error: 'Application already activated',
        message: 'This approved application has already been activated. Please sign in or use password recovery.'
      });
    }

    let token = '';

    if (supabaseAdmin) {
      // 1. Create or retrieve user in Supabase Auth (preventing staff, client, or existing confirmed user takeover)
      const { data: authUser, error: authErr } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: true,
        user_metadata: {
          role: 'affiliate',
          full_name: application.fullName,
          affiliate_application_id: application.id
        }
      });

      let userId = authUser?.user?.id;

      if (authErr) {
        const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers();
        if (listErr) {
          return res.status(500).json({ error: `Failed to inspect existing auth records: ${listErr.message}` });
        }
        const existing = listData?.users?.find(u => u.email?.toLowerCase() === normalizedEmail);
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
              message: 'Cannot activate an affiliate account over a privileged governance email address.'
            });
          }

          const { data: existingClientProfile } = await supabaseAdmin
            .from('client_profiles')
            .select('id,status')
            .eq('id', existing.id)
            .maybeSingle();

          userId = existing.id;
          const { data: existingAffiliateRecord, error: existingAffiliateLookupError } = await supabaseAdmin
            .from('affiliates')
            .select('id')
            .eq('user_id', existing.id)
            .maybeSingle();
          if (existingAffiliateLookupError) {
            return res.status(500).json({
              error: 'Account Recovery Check Failed',
              message: existingAffiliateLookupError.message
            });
          }

          // Recover an interrupted activation: Auth may have created the user before
          // a later database insert failed. The signed activation token has already
          // proven the approved application; also verify the password already set.
          const recoverablePartialActivation =
            !existingAffiliateRecord &&
            (existingProfile?.role === 'affiliate' ||
              existing.user_metadata?.affiliate_application_id === application.id);

          if (existingClientProfile) {
            // Existing clients retain their current password when adding affiliate access.
            const existingLogin = await signInWithSupabasePassword(normalizedEmail, password);
            if (existingLogin?.error || !existingLogin?.data?.user) {
              return res.status(401).json({
                error: 'Existing Client Authentication Required',
                message: 'This email already has a Client Portal account. Enter your existing Client Portal password to add the affiliate partnership to the same account.'
              });
            }
          } else if (recoverablePartialActivation) {
            const existingLogin = await signInWithSupabasePassword(normalizedEmail, password);
            if (existingLogin?.error || !existingLogin?.data?.user) {
              return res.status(401).json({
                error: 'Previous Activation Password Required',
                message: 'A previous activation attempt already created this account. Enter the password you set during that attempt. If you no longer have it, use password recovery before retrying.'
              });
            }
          } else {
            if (existing.last_sign_in_at || existing.email_confirmed_at) {
              return res.status(409).json({
                error: 'Account Conflict',
                message: 'An authenticated account already exists for this email address. Please contact the R3 Secretariat.'
              });
            }
            const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
              password,
              email_confirm: true,
              user_metadata: {
                role: 'affiliate',
                full_name: application.fullName,
                affiliate_application_id: application.id
              }
            });
            if (updErr) {
              return res.status(500).json({ error: `Failed to update auth credentials: ${updErr.message}` });
            }
          }
        } else {
          return res.status(400).json({ error: `Failed to create auth credentials: ${authErr.message}` });
        }
      }

      if (!userId) {
        return res.status(500).json({ error: 'Unable to establish authenticated user ID.' });
      }

      // 2. Upsert profile in public.profiles table
      const { error: profileErr } = await supabaseAdmin.from('profiles').upsert({
        id: userId,
        email: normalizedEmail,
        full_name: application.fullName,
        role: 'affiliate',
        status: 'active',
        updated_at: new Date().toISOString()
      });

      if (profileErr) {
        throw new Error(`Database error saving partner profile: ${profileErr.message}`);
      }

      // 3. Create or find affiliate partner record with collision-free referral code
      let affiliate = await getAffiliateByUserId(userId);
      if (!affiliate) {
        const refCode = await generateUniqueReferralCode(application.fullName.split(' ').pop() || 'PARTNER');
        affiliate = await createAffiliate({
          userId,
          fullName: application.fullName,
          email: normalizedEmail,
          businessName: application.businessName,
          referralCode: refCode,
          approvedRatePercent: 10.0
        });
      }

      // 4. Update application with activated affiliate id
      const { error: appUpdErr } = await supabaseAdmin
        .from('affiliate_applications')
        .update({
          activated_affiliate_id: affiliate.id,
          updated_at: new Date().toISOString()
        })
        .eq('id', application.id);

      if (appUpdErr) {
        throw new Error(`Database error linking activated affiliate: ${appUpdErr.message}`);
      }

      // Mark affiliate as the active portal persona while preserving all other app metadata.
      const { data: currentAuthUser } = await supabaseAdmin.auth.admin.getUserById(userId);
      await supabaseAdmin.auth.admin.updateUserById(userId, {
        app_metadata: { ...(currentAuthUser?.user?.app_metadata || {}), r3_active_role: 'affiliate' }
      });

      // 5. Generate real Supabase Auth session token
      const signInResult = await signInWithSupabasePassword(normalizedEmail, password);
      token = signInResult?.data?.session?.access_token || '';
      if (!token) {
        return res.status(500).json({
          error: 'Session Issuance Failed',
          message: 'Account was activated in the database, but a login session could not be issued. Please sign in manually.'
        });
      }

      await recordAuditLog(
        normalizedEmail,
        'affiliate',
        'AFFILIATE_ACTIVATED',
        'affiliates',
        affiliate.id,
        `Partner account activated for ${application.referenceNumber} (${affiliate.referralCode})`,
        req.ip
      ).catch(err => console.warn('[R3 Affiliate Activation] Audit log notice:', err.message));

      const { data: clientMembership } = await supabaseAdmin
        .from('client_profiles')
        .select('id,membership_tier')
        .eq('id', userId)
        .maybeSingle();
      const accountRoles = clientMembership ? ['client', 'affiliate'] : ['affiliate'];

      return res.json({
        success: true,
        message: clientMembership
          ? 'Affiliate partnership added to your existing R3 account. Your client membership remains active.'
          : 'Affiliate partnership account successfully activated. You may now access the Affiliate Dashboard.',
        token,
        affiliateNumber: affiliate.affiliateNumber,
        referralCode: affiliate.referralCode,
        user: {
          id: userId,
          email: normalizedEmail,
          fullName: application.fullName,
          role: 'affiliate',
          roles: accountRoles,
          status: 'active',
          affiliate,
          affiliateId: affiliate.id,
          clientId: clientMembership?.id,
          membershipTier: clientMembership?.membership_tier
        }
      });
    }

    if (isProduction) {
      throw new Error('Supabase admin client unavailable in production.');
    }

    // Non-production local dev/test fallback: create affiliate + user credentials cleanly
    const devUserId = `usr_aff_${Date.now()}`;
    const refCode = await generateUniqueReferralCode(application.fullName.split(' ').pop() || 'PARTNER');
    const affiliate = await createAffiliate({
      userId: devUserId,
      fullName: application.fullName,
      email: normalizedEmail,
      businessName: application.businessName,
      referralCode: refCode,
      approvedRatePercent: 10.0
    });
    const { hash, salt } = hashPassword(password);
    memoryDb.users.push({
      id: devUserId,
      email: normalizedEmail,
      fullName: application.fullName,
      role: 'affiliate',
      status: 'active',
      affiliateId: affiliate.id,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: new Date().toISOString()
    });
    application.activatedAffiliateId = affiliate.id;

    await recordAuditLog(
      normalizedEmail,
      'affiliate',
      'AFFILIATE_ACTIVATED',
      'affiliates',
      affiliate.id,
      `Partner account activated in dev mode for ${application.referenceNumber} (${affiliate.referralCode})`,
      req.ip
    );

    res.json({
      success: true,
      message: 'Affiliate partnership account successfully activated (development test mode).',
      token: normalizedEmail,
      affiliateNumber: affiliate.affiliateNumber,
      referralCode: affiliate.referralCode,
      user: {
        id: devUserId,
        email: normalizedEmail,
        fullName: application.fullName,
        role: 'affiliate',
        status: 'active',
        affiliate
      }
    });
  } catch (err: any) {
    console.error('[R3 Affiliate Activation Error]:', err);
    res.status(500).json({ error: 'Activation failed', message: err.message });
  }
});

// 4. Password Recovery: Request Reset Link
authRouter.post('/forgot-password', async (req: AuthenticatedRequest, res: Response) => {
  const { email } = req.body;
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Valid email address is required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const origin = resolveAppOrigin(req);

  try {
    if (supabaseAdmin) {
      const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: normalizedEmail,
        options: {
          redirectTo: `${origin}/reset-password`
        }
      });

      if (!error && data?.properties?.action_link) {
        await sendPasswordResetEmail({
          email: normalizedEmail,
          resetUrl: data.properties.action_link
        });
      }
    }

    res.json({
      success: true,
      message: 'If an active account exists for this address, password reset instructions have been dispatched.'
    });
  } catch (err: any) {
    console.error('[R3 Forgot Password Error]:', err);
    res.json({
      success: true,
      message: 'If an active account exists for this address, password reset instructions have been dispatched.'
    });
  }
});
