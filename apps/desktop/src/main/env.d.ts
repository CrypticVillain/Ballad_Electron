/// <reference types="electron-vite/node" />

/** Build-time settings (electron-vite reads them from apps/desktop/.env.local; see .env.example). */
interface ImportMetaEnv {
  /** The suite's Supabase project: https://<project-ref>.supabase.co. Not set: there's no cloud in this copy (main/cloud/config.ts). */
  readonly MAIN_VITE_SUPABASE_URL?: string;
  /** Its publishable key (meant to ship in the app: Row Level Security limits what it can do). */
  readonly MAIN_VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
