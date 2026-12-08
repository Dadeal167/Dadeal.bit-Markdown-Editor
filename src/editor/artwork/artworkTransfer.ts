const MAX_PNG_LENGTH = 6 * 1024 * 1024

export interface ArtworkImage {
  png: string
  alt: string
}

export function readArtworkMessage(message: unknown): Record<string, unknown> | undefined {
  return message && typeof message === 'object' ? message as Record<string, unknown> : undefined
}

export function validArtworkRequest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

export function readArtwork(message: Record<string, unknown>): ArtworkImage | undefined {
  if (typeof message.alt !== 'string' || message.alt.length > 120 ||
      typeof message.png !== 'string' || message.png.length > MAX_PNG_LENGTH ||
      !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(message.png)) return
  return { png: message.png, alt: message.alt.trim() || '图片转公式配图' }
}
