import { Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';
import { WebhooksRepository } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.repository';
import { WebhooksDto } from '@gitroom/nestjs-libraries/dtos/webhooks/webhooks.dto';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

export const WEBHOOK_SIGNATURE_HEADER = 'X-Alprints-Signature';

@Injectable()
export class WebhooksService {
  constructor(private _webhooksRepository: WebhooksRepository) {}

  getTotal(orgId: string) {
    return this._webhooksRepository.getTotal(orgId);
  }

  async getWebhooks(orgId: string) {
    const webhooks = await this._webhooksRepository.getWebhooks(orgId);
    const missing = webhooks.filter((p) => !p.secret).map((p) => p.id);
    if (!missing.length) {
      return webhooks;
    }

    await this._webhooksRepository.fillMissingSecrets(orgId, missing);
    return this._webhooksRepository.getWebhooks(orgId);
  }

  createWebhook(orgId: string, body: WebhooksDto) {
    return this._webhooksRepository.createWebhook(orgId, body);
  }

  deleteWebhook(orgId: string, id: string) {
    return this._webhooksRepository.deleteWebhook(orgId, id);
  }

  // t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">, the format Studio uses for its callbacks
  signature(secret: string, body: string, timestamp: number) {
    const v1 = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    return `t=${timestamp},v1=${v1}`;
  }

  // Throws when the receiver does not answer 2xx, so the caller can retry.
  // Returns false when the webhook was deleted in the meantime.
  async sendWebhook(orgId: string, webhookId: string, body: string) {
    let webhook = await this._webhooksRepository.getWebhookById(
      orgId,
      webhookId
    );
    if (!webhook) {
      return false;
    }

    if (!webhook.secret) {
      await this._webhooksRepository.fillMissingSecrets(orgId, [webhookId]);
      webhook = await this._webhooksRepository.getWebhookById(orgId, webhookId);
      if (!webhook) {
        return false;
      }
    }

    // webhook.url is validated at save time, but DNS can change
    // between then and now - pin resolution like every other
    // user-influenced outbound request.
    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [WEBHOOK_SIGNATURE_HEADER]: this.signature(
          webhook.secret!,
          body,
          Math.floor(Date.now() / 1000)
        ),
      },
      body,
      signal: AbortSignal.timeout(30000),
      // @ts-ignore — undici option, not in lib.dom fetch types
      dispatcher: getSsrfSafeDispatcher(),
    });

    if (!response.ok) {
      throw new Error(`Webhook ${webhookId} answered ${response.status}`);
    }

    return true;
  }
}
