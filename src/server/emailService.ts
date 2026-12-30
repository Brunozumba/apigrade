import { logger } from './logger.ts';

export interface EmailSendResult {
  configured: boolean;
  delivered: boolean;
  provider: 'resend' | 'none';
  error?: string;
}

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  category?:
    | 'email_verification'
    | 'password_reset'
    | 'email_change'
    | 'security_alert'
    | 'two_factor_enabled'
    | 'admin_notice';
}

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(process.env['RESEND_API_KEY']?.trim());
}

export function getEmailProviderName(): 'resend' | 'none' {
  return isEmailDeliveryConfigured() ? 'resend' : 'none';
}

/**
 * Sends transactional email using Resend when RESEND_API_KEY is configured in server env.
 * Never invents credentials and never logs email bodies, tokens, or API keys.
 */
export async function sendTransactionalEmail(input: TransactionalEmailInput): Promise<EmailSendResult> {
  const apiKey = process.env['RESEND_API_KEY']?.trim() ?? '';
  const from = (process.env['EMAIL_FROM'] || process.env['SMTP_FROM'] || 'ApiGrade <no-reply@apigrade.com>').trim();

  if (!apiKey) {
    return { configured: false, delivered: false, provider: 'none' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      logger.warn('Transactional email delivery returned non-2xx', {
        statusCode: res.status,
        meta: { category: input.category, provider: 'resend' },
      });
      return {
        configured: true,
        delivered: false,
        provider: 'resend',
        error: `HTTP ${res.status}`,
      };
    }

    return { configured: true, delivered: true, provider: 'resend' };
  } catch (err) {
    logger.warn('Transactional email delivery failed', {
      meta: { category: input.category, provider: 'resend' },
      errorCategory: err instanceof Error ? err.name : 'network_error',
    });
    return {
      configured: true,
      delivered: false,
      provider: 'resend',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
