import { db } from '../db/index.ts';
import { notificationRecords } from '../db/schema.ts';
import { maskContactInfo } from '../lib/sourceVerification.ts';

export type NotificationChannel = 'in_app' | 'sms' | 'email' | 'voice';

export interface NotificationIntegrationStatus {
  in_app: { configured: boolean; provider: string; notes: string };
  sms: { configured: boolean; provider: string; missingEnvVars: string[] };
  email: { configured: boolean; provider: string; missingEnvVars: string[] };
  voice: { configured: boolean; provider: string; missingEnvVars: string[] };
}

export function getNotificationProvidersStatus(): NotificationIntegrationStatus {
  const smsMissing = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'].filter(
    (k) => !process.env[k]?.trim(),
  );
  const emailMissing = ['RESEND_API_KEY', 'NOTIFICATION_FROM_EMAIL'].filter(
    (k) => !process.env[k]?.trim(),
  );
  const voiceMissing = ['GNANI_API_KEY', 'GNANI_ACCESS_KEY'].filter(
    (k) => !process.env[k]?.trim(),
  );

  return {
    in_app: {
      configured: true,
      provider: 'ArogyaRelay In-App Tracker (PostgreSQL)',
      notes: 'Updates appear immediately when citizens look up their Request Reference Number.',
    },
    sms: {
      configured: smsMissing.length === 0,
      provider: 'Twilio SMS API',
      missingEnvVars: smsMissing,
    },
    email: {
      configured: emailMissing.length === 0,
      provider: 'Resend Email API',
      missingEnvVars: emailMissing,
    },
    voice: {
      configured: voiceMissing.length === 0,
      provider: 'Gnani.ai Automated Voice Callback',
      missingEnvVars: voiceMissing,
    },
  };
}

export async function dispatchStatusNotification(params: {
  requestId: number;
  channel: NotificationChannel;
  recipientContact: string;
  contactConsent: boolean;
  message: string;
}) {
  const { requestId, channel, recipientContact, contactConsent, message } = params;

  if (channel === 'in_app') {
    const [record] = await db
      .insert(notificationRecords)
      .values({
        requestId,
        channel: 'in_app',
        recipientMasked: 'Citizen Request Tracker',
        message,
        provider: 'ArogyaRelay In-App',
        deliveryStatus: 'delivered',
        providerError: '',
      })
      .returning();
    return record;
  }

  if (!contactConsent || !recipientContact.trim()) {
    const [record] = await db
      .insert(notificationRecords)
      .values({
        requestId,
        channel,
        recipientMasked: 'Not consented / missing',
        message,
        provider: channel === 'sms' ? 'Twilio SMS' : channel === 'email' ? 'Resend Email' : 'Gnani.ai Voice',
        deliveryStatus: 'failed',
        providerError: 'Citizen has not provided contact details with notification consent.',
      })
      .returning();
    return record;
  }

  const masked = maskContactInfo(recipientContact);
  const status = getNotificationProvidersStatus();

  if (channel === 'sms') {
    if (!status.sms.configured) {
      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'sms',
          recipientMasked: masked,
          message,
          provider: 'Twilio SMS',
          deliveryStatus: 'unconfigured',
          providerError: `Missing credentials: ${status.sms.missingEnvVars.join(', ')}`,
        })
        .returning();
      return record;
    }

    try {
      const sid = process.env['TWILIO_ACCOUNT_SID']!;
      const token = process.env['TWILIO_AUTH_TOKEN']!;
      const from = process.env['TWILIO_FROM_NUMBER']!;
      const formBody = new URLSearchParams({
        To: recipientContact.trim(),
        From: from,
        Body: message,
      });
      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
        signal: AbortSignal.timeout(10000),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        const [record] = await db
          .insert(notificationRecords)
          .values({
            requestId,
            channel: 'sms',
            recipientMasked: masked,
            message,
            provider: 'Twilio SMS',
            deliveryStatus: 'failed',
            providerError: `Twilio HTTP ${resp.status}: ${errText.slice(0, 180)}`,
          })
          .returning();
        return record;
      }

      // Twilio accepts message as 'sent' / queued until webhook confirms delivery — never fake 'delivered'
      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'sms',
          recipientMasked: masked,
          message,
          provider: 'Twilio SMS',
          deliveryStatus: 'sent',
          providerError: '',
        })
        .returning();
      return record;
    } catch (error) {
      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'sms',
          recipientMasked: masked,
          message,
          provider: 'Twilio SMS',
          deliveryStatus: 'failed',
          providerError: error instanceof Error ? error.message : 'Network error contacting Twilio',
        })
        .returning();
      return record;
    }
  }

  if (channel === 'email') {
    if (!status.email.configured) {
      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'email',
          recipientMasked: masked,
          message,
          provider: 'Resend Email',
          deliveryStatus: 'unconfigured',
          providerError: `Missing credentials: ${status.email.missingEnvVars.join(', ')}`,
        })
        .returning();
      return record;
    }

    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env['RESEND_API_KEY']}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env['NOTIFICATION_FROM_EMAIL'],
          to: [recipientContact.trim()],
          subject: 'ArogyaRelay AI — Healthcare Request Status Update',
          text: message,
        }),
        signal: AbortSignal.timeout(10000),
      });

      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'email',
          recipientMasked: masked,
          message,
          provider: 'Resend Email',
          deliveryStatus: resp.ok ? 'sent' : 'failed',
          providerError: resp.ok ? '' : `Resend HTTP ${resp.status}`,
        })
        .returning();
      return record;
    } catch (error) {
      const [record] = await db
        .insert(notificationRecords)
        .values({
          requestId,
          channel: 'email',
          recipientMasked: masked,
          message,
          provider: 'Resend Email',
          deliveryStatus: 'failed',
          providerError: error instanceof Error ? error.message : 'Network error contacting Resend',
        })
        .returning();
      return record;
    }
  }

  // Voice channel
  const [record] = await db
    .insert(notificationRecords)
    .values({
      requestId,
      channel: 'voice',
      recipientMasked: masked,
      message,
      provider: 'Gnani.ai Voice',
      deliveryStatus: status.voice.configured ? 'failed' : 'unconfigured',
      providerError: status.voice.configured
        ? 'Outbound voice callback webhook endpoint not configured.'
        : `Missing credentials: ${status.voice.missingEnvVars.join(', ')}`,
    })
    .returning();
  return record;
}
