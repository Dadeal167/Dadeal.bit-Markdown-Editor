import type { SupabaseClient } from '@supabase/supabase-js'

export interface DocumentShare {
  token: string
  document_id: string
  title: string
}

export function shareUrl(token: string) {
  const link = new URL('./', location.href)
  link.searchParams.set('share', token)
  return link.href
}

export async function listShares(client: SupabaseClient, userId: string): Promise<DocumentShare[]> {
  const { data, error } = await client.from('markdown_document_shares')
    .select('token, document_id, title').eq('user_id', userId).order('updated_at', { ascending: false })
  if (error) throw new Error('无法读取分享链接。请稍后重试。')
  return data
}

export async function publishShare(client: SupabaseClient, documentId: string, title: string, html: string) {
  const { data, error } = await client.rpc('publish_markdown_share', {
    p_document_id: documentId, p_title: title, p_html: html,
  })
  if (error || typeof data !== 'string') throw new Error('无法创建分享链接。请检查网络后重试。')
  return { token: data, document_id: documentId, title }
}

export async function revokeShare(client: SupabaseClient, token: string) {
  const { error } = await client.from('markdown_document_shares').delete().eq('token', token)
  if (error) throw new Error('无法撤销分享链接。请稍后重试。')
}
