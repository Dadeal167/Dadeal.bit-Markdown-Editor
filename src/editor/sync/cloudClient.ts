import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface CloudSyncConfig {
  url: string
  publishableKey: string
}

let connection: { config: CloudSyncConfig; client: SupabaseClient } | undefined

export function getCloudSyncClient(config: CloudSyncConfig): SupabaseClient {
  if (connection?.config.url === config.url && connection.config.publishableKey === config.publishableKey) {
    return connection.client
  }

  const client = createClient(config.url, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  })
  connection = { config: { ...config }, client }
  return client
}
