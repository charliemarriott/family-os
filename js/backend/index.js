// Picks where the data lives: the online database if js/config.js is filled in,
// otherwise demo mode on this device.

import { CONFIG } from '../config.js';
import { createLocalBackend } from './local.js';

export async function pickBackend() {
  if (CONFIG.supabaseUrl && CONFIG.supabaseAnonKey) {
    try {
      const { createSupabaseBackend } = await import('./supabase.js');
      return await createSupabaseBackend(CONFIG);
    } catch (e) {
      console.error('Could not reach the online database, using demo mode', e);
    }
  }
  return createLocalBackend();
}
