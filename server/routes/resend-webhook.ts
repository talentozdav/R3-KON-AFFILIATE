import { Router, Request, Response } from 'express';
import { Resend } from 'resend';
import { supabaseAdmin } from '../supabase.js';

export const resendWebhookRouter = Router();

const resendApiKey = process.env.RESEND_API_KEY;
const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || '';
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  if (typeof value === 'string' && value.length > 0) return [value];
  return [];
}

resendWebhookRouter.post('/', async (req: Request, res: Response) => {
  if (!resend || !resendApiKey || !webhookSecret) {
    console.error('[R3 Resend Webhook] Server configuration is incomplete.');
    return res.status(503).json({ error: 'Resend webhook is not configured.' });
  }

  if (!supabaseAdmin) {
    console.error('[R3 Resend Webhook] Supabase service client is unavailable.');
    return res.status(503).json({ error: 'Webhook storage is temporarily unavailable.' });
  }

  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'Expected an unparsed JSON request body.' });
  }

  const payload = req.body.toString('utf8');
  const svixId = headerValue(req.headers['svix-id']);
  const svixTimestamp = headerValue(req.headers['svix-timestamp']);
  const svixSignature = headerValue(req.headers['svix-signature']);

  if (!svixId || !svixTimestamp || !svixSignature) {
    return res.status(400).json({ error: 'Missing webhook signature headers.' });
  }

  let event: any;
  try {
    event = resend.webhooks.verify({
      payload,
      headers: {
        id: svixId,
        timestamp: svixTimestamp,
        signature: svixSignature
      },
      webhookSecret
    });
  } catch (error: any) {
    console.warn('[R3 Resend Webhook] Signature verification rejected a request.');
    return res.status(400).json({ error: 'Invalid webhook signature.' });
  }

  if (!event || typeof event.type !== 'string' || !event.data || typeof event.data !== 'object') {
    return res.status(400).json({ error: 'Invalid Resend event payload.' });
  }

  const data = event.data as Record<string, any>;
  const emailId = typeof data.email_id === 'string'
    ? data.email_id
    : typeof data.id === 'string' ? data.id : null;
  const recipients = asStringArray(data.to);
  const occurredAt = typeof event.created_at === 'string' ? event.created_at : null;

  try {
    // Upsert by Svix event ID. A retry of a completed event is acknowledged without reprocessing.
    const { error: upsertError } = await supabaseAdmin
      .from('resend_webhook_events')
      .upsert({
        provider_event_id: svixId,
        event_type: event.type,
        email_id: emailId,
        sender: typeof data.from === 'string' ? data.from : null,
        recipients,
        subject: typeof data.subject === 'string' ? data.subject : null,
        payload: event,
        processing_status: 'received',
        occurred_at: occurredAt,
        updated_at: new Date().toISOString()
      }, {
        onConflict: 'provider_event_id',
        ignoreDuplicates: true
      });

    if (upsertError) throw new Error(`Unable to persist webhook event: ${upsertError.message}`);

    const { data: existing, error: lookupError } = await supabaseAdmin
      .from('resend_webhook_events')
      .select('id, processing_status')
      .eq('provider_event_id', svixId)
      .maybeSingle();

    if (lookupError || !existing) {
      throw new Error(lookupError?.message || 'Webhook event could not be retrieved after persistence.');
    }

    if (existing.processing_status === 'processed') {
      return res.status(200).json({ received: true, duplicate: true });
    }

    const { error: processingError } = await supabaseAdmin
      .from('resend_webhook_events')
      .update({
        processing_status: 'processing',
        last_error: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', existing.id);

    if (processingError) throw new Error(`Unable to claim webhook event: ${processingError.message}`);

    let inboundFields: Record<string, unknown> = {};
    if (event.type === 'email.received') {
      if (!emailId) throw new Error('Inbound event did not include an email_id.');

      const { data: receivedEmail, error: receiveError } = await resend.emails.receiving.get(emailId);
      if (receiveError || !receivedEmail) {
        throw new Error(receiveError?.message || 'Resend could not return the received email content.');
      }

      inboundFields = {
        received_text: typeof receivedEmail.text === 'string' ? receivedEmail.text.slice(0, 250000) : null,
        received_html: typeof receivedEmail.html === 'string' ? receivedEmail.html.slice(0, 250000) : null,
        received_headers: receivedEmail.headers || null,
        attachments: Array.isArray(receivedEmail.attachments)
          ? receivedEmail.attachments.map((attachment: any) => ({
              id: attachment.id,
              filename: attachment.filename,
              content_type: attachment.content_type,
              size: attachment.size
            }))
          : Array.isArray(data.attachments) ? data.attachments : []
      };
    }

    const { error: completeError } = await supabaseAdmin
      .from('resend_webhook_events')
      .update({
        ...inboundFields,
        processing_status: 'processed',
        processed_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', existing.id);

    if (completeError) throw new Error(`Unable to complete webhook event: ${completeError.message}`);

    console.log(`[R3 Resend Webhook] Processed ${event.type} event ${svixId}.`);
    return res.status(200).json({ received: true, processed: true, type: event.type });
  } catch (error: any) {
    const message = String(error?.message || 'Webhook processing failed').slice(0, 500);
    await supabaseAdmin
      .from('resend_webhook_events')
      .update({
        processing_status: 'failed',
        last_error: message,
        updated_at: new Date().toISOString()
      })
      .eq('provider_event_id', svixId)
      .then(() => undefined, () => undefined);

    console.error(`[R3 Resend Webhook] Processing failed for ${event.type} event ${svixId}:`, message);
    return res.status(500).json({ error: 'Webhook processing failed. Resend may retry this event.' });
  }
});
