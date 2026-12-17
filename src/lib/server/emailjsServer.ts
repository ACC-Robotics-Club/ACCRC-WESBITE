/**
 * Server-side EmailJS sender for automatic (cron) task emails.
 *
 * It reuses the same EmailJS service + template as src/lib/clubEmail.ts. EmailJS
 * only allows server calls when the account's private key (accessToken) is
 * supplied, so this needs the optional EMAILJS_PRIVATE_KEY environment variable.
 * Without it, automatic emails stay queued (`pending_dispatch`) and the admin
 * dashboard can dispatch them from the browser using the existing public key.
 */
export interface ServerEmailResult {
  sent: boolean;
  queued?: boolean;
  problem?: string;
}

const EMAILJS = {
  serviceId: process.env.NEXT_PUBLIC_EMAILJS_SERVICE_ID?.trim() || process.env.EMAILJS_SERVICE_ID?.trim() || 'service_lr2nwbb',
  templateId: process.env.NEXT_PUBLIC_EMAILJS_TEMPLATE_ID?.trim() || process.env.EMAILJS_TEMPLATE_ID?.trim() || 'template_xwvt34m',
  publicKey: process.env.NEXT_PUBLIC_EMAILJS_PUBLIC_KEY?.trim() || process.env.EMAILJS_PUBLIC_KEY?.trim() || 'E1sdmb3CYhQKFPP4b',
  privateKey: process.env.EMAILJS_PRIVATE_KEY?.trim() || '',
};

export const serverEmailConfigured = () => Boolean(EMAILJS.privateKey);

export async function sendTaskEmailServer(params: {
  toEmail: string;
  toName?: string;
  subject: string;
  html: string;
  extra?: Record<string, string>;
}): Promise<ServerEmailResult> {
  if (!params.toEmail) return { sent: false, problem: 'The member has no registered email address.' };
  if (!EMAILJS.privateKey) {
    return {
      sent: false,
      queued: true,
      problem: 'EMAILJS_PRIVATE_KEY is not set, so the email is queued for browser dispatch from the admin dashboard.',
    };
  }
  try {
    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: EMAILJS.serviceId,
        template_id: EMAILJS.templateId,
        user_id: EMAILJS.publicKey,
        accessToken: EMAILJS.privateKey,
        template_params: {
          to_email: params.toEmail,
          ...(params.toName ? { to_name: params.toName } : {}),
          subject: params.subject,
          message_html: params.html,
          ...(params.extra || {}),
        },
      }),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      return { sent: false, problem: `EmailJS refused the email (${response.status}${detail ? `: ${detail}` : ''}).` };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, problem: `Could not reach EmailJS (${(error as Error)?.message || 'network error'}).` };
  }
}
