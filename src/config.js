/* Supabase connection and app-wide constants.
   The anon key is public by design: security comes from the database rules in
   supabase/migrations. Never put the service_role / secret key in this file. */
import { createClient } from "@supabase/supabase-js";

/* Tests and local development can point at another Supabase via VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. */
const env = import.meta.env || {};
export const SUPABASE_URL = env.VITE_SUPABASE_URL || "https://dzlqsgpjwrajtcqoyiwk.supabase.co";
export const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR6bHFzZ3Bqd3JhanRjcW95aXdrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMTE4NjMsImV4cCI6MjExMTc4Nzg2M30.GIcUHLUJVJ4EQt9i5DtY-UbjdrYXBeadX_277hAi8nk";

/* The public website: used for email links, which must open the website even from the app. */
export const SITE_URL = "https://fetchmymatch.netlify.app";

export const BUCKET = "pet-photos";
export const LOOKS = ["One-on-one meetups", "Walk buddies", "Weekly hangouts", "New friends for me too"];
export const ENERGY = ["Chill", "Playful", "Zoomies"];
export const SPECIES = ["Dog"]; // The Dog Club is for dogs; older listings may still hold other species
export const MIN_AGE = 18;
export const MAX_PHOTOS = 6;
export const MAX_PETS = 5;
export const PAGE_SIZE = 24;
export const DECK_SIZE = 20;
export const DISTANCES = [5, 10, 25, 50, 100]; // km; "" means anywhere

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
