// Woken by Vercel's queue when a family has a notification due (server/notify.js).
import { handleCallback } from '@vercel/queue';
import { tick } from '../server/notify.js';

export const POST = handleCallback(async ({ familyId }) => { await tick(familyId); }, {
  retry: (error, { deliveryCount }) => (deliveryCount > 5 ? { acknowledge: true } : { afterSeconds: 60 * deliveryCount }),
});
