// Family OS settings for where the data lives.
//
// Left empty, Family OS runs in DEMO MODE: accounts and data are saved only in
// this browser, Google sign-in is switched off, and the assistant uses simple
// rules (or an OpenRouter key you paste into Settings, kept on this device).
//
// To switch on real accounts, a shared database and the server-side AI, fill in
// the two Supabase values below. See docs/SETUP.md for every click.
//
// These two values are safe to publish: the "anon" key only lets people do what
// the database's security rules allow (each family can only see its own data).
// NEVER put the OpenRouter key or the Supabase "service_role" key in this file.

export const CONFIG = {
  supabaseUrl: '', // e.g. 'https://abcdefghijkl.supabase.co'
  supabaseAnonKey: '', // the long "anon public" key from Supabase, Project Settings, API
};
