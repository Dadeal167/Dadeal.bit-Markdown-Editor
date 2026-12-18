import type { SupabaseClient } from '@supabase/supabase-js'
import { docLabel, type Doc, type DocFolder } from '../documents'
import { readFolders, validFolderId } from '../docFolders'

export interface CloudDocumentBinding {
  userId: string
  documentId: string
  revision: number
  syncedAt?: number
  localAt?: number
}

export interface CloudDocumentSummary {
  document_id: string
  revision: number
  updated_at: string
  label: string | null
}

const TABLE = 'markdown_sync_documents'
const PAGE_SIZE = 100

export type RemoteDocument = Omit<Doc, 'id'> & { folder?: DocFolder }
export type PortableDocument = Doc & { folder?: DocFolder }

function payloadFor(doc: Doc, folder?: DocFolder) {
  return {
    title: doc.title,
    label: docLabel(doc),
    md: doc.md,
    at: doc.at,
    numberEquations: doc.numberEquations ?? false,
    exportContents: doc.exportContents ?? false,
    folderId: doc.folderId,
    folderName: folder?.name,
    folderColor: folder?.color,
  }
}

function requireResult<T>(data: T, error: { code?: string } | null): NonNullable<T> {
  if (error?.code === 'PGRST205' || error?.code === 'PGRST202') {
    throw new Error('云端文档库还未初始化。请联系站点管理员。')
  }
  if (error || data == null) throw new Error('无法读取或保存云端文档，请稍后重试。')
  return data
}

export async function listCloudDocuments(client: SupabaseClient, userId: string): Promise<CloudDocumentSummary[]> {
  const items: CloudDocumentSummary[] = []
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await client.from(TABLE).select('document_id, revision, updated_at, label:payload->>label')
      .eq('user_id', userId).not('payload', 'is', null)
      .order('updated_at', { ascending: false }).order('document_id').range(start, start + PAGE_SIZE - 1)
    const page = requireResult(data, error) as CloudDocumentSummary[]
    items.push(...page)
    if (page.length < PAGE_SIZE) return items
  }
}

export async function readCloudDocument(client: SupabaseClient, userId: string, documentId: string) {
  const { data, error } = await client.from(TABLE).select('revision, payload, updated_at').eq('user_id', userId)
    .eq('document_id', documentId).not('payload', 'is', null).maybeSingle()
  if (!error && !data) throw new Error('这份云端文档已删除。请刷新列表。')
  const item = requireResult(data, error)
  const body = item.payload
  if (!Number.isSafeInteger(item.revision) || item.revision < 1 || !body ||
      typeof body.title !== 'string' || typeof body.md !== 'string' ||
      typeof body.at !== 'number' || !Number.isFinite(body.at)) {
    throw new Error('云端文档的格式有误。')
  }
  const syncedAt = Date.parse(item.updated_at) || undefined
  const [folder] = readFolders([{ id: body.folderId, name: body.folderName, color: body.folderColor }])
  const doc: RemoteDocument = {
    folder,
    title: body.title, md: body.md, at: body.at,
    numberEquations: body.numberEquations === true, exportContents: body.exportContents === true,
    folderId: validFolderId(body.folderId) ? body.folderId : undefined,
    cloudSync: { userId, documentId, revision: item.revision, syncedAt, localAt: body.at },
  }
  return doc
}

export async function writeCloudDocument(client: SupabaseClient, userId: string, documentId: string,
  expectedRevision: number, doc: PortableDocument | null): Promise<CloudDocumentBinding | null> {
  const { data, error } = await client.rpc('write_markdown_sync_document', {
    p_user_id: userId, p_document_id: documentId, p_expected_revision: expectedRevision,
    p_payload: doc ? payloadFor(doc, doc.folder) : null,
  })
  if (!error && data == null) return null
  const result = requireResult(data, error)
  if (result.user_id !== userId || result.document_id !== documentId || !Number.isSafeInteger(result.revision)) {
    throw new Error('云端返回了无法识别的保存结果。请刷新文档列表。')
  }
  return { userId, documentId, revision: result.revision, syncedAt: Date.parse(result.updated_at) || Date.now() }
}
