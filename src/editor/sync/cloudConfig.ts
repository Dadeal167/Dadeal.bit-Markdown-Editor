// Vite includes these public client values only in the online build.
export const cloudConfig = import.meta.env.MODE === 'online' &&
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ? {
    url: String(import.meta.env.VITE_SUPABASE_URL),
    publishableKey: String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  } : null
