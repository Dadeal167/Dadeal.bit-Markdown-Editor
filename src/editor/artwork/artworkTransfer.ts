const MAX_PNG_LENGTH = 6 * 1024 * 1024
const MAX_SOURCE_LENGTH = 4 * 1024 * 1024

export interface ArtworkProject {
  version: 1
  source: string
  name: string
  colors: number
  resolution: number
  speckles: boolean
  outline: boolean
}

export interface ArtworkImage {
  png: string
  alt: string
  project?: ArtworkProject
}

export function readArtworkMessage(message: unknown): Record<string, unknown> | undefined {
  return message && typeof message === 'object' ? message as Record<string, unknown> : undefined
}

export function validArtworkRequest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

export function readArtworkProject(value: unknown): ArtworkProject | undefined {
  const project = readArtworkMessage(value)
  if (!project || project.version !== 1 || typeof project.name !== 'string' || project.name.length > 120 ||
      typeof project.source !== 'string' || project.source.length > MAX_SOURCE_LENGTH ||
      !/^data:image\/(?:png;base64,iVBORw0KGgo|webp;base64,UklGR)[A-Za-z0-9+/]+={0,2}$/.test(project.source) ||
      typeof project.colors !== 'number' || !Number.isInteger(project.colors) || project.colors < 4 || project.colors > 64 ||
      typeof project.resolution !== 'number' || !Number.isInteger(project.resolution) ||
      project.resolution < 128 || project.resolution > 1536 ||
      typeof project.speckles !== 'boolean' || typeof project.outline !== 'boolean') return
  const { source, name, colors, resolution, speckles, outline } = project
  return { version: 1, source, name, colors, resolution, speckles, outline }
}

export function decodeArtworkTitle(encoded: string | undefined): ArtworkProject | undefined {
  if (!encoded || encoded.length > 3 * MAX_SOURCE_LENGTH + 2048) return
  try {
    return readArtworkProject(JSON.parse(decodeURIComponent(encoded)))
  } catch { /* Keep the preview image even when its editing data is invalid. */ }
}

export function readArtwork(message: Record<string, unknown>): ArtworkImage | undefined {
  if (typeof message.alt !== 'string' || message.alt.length > 120 ||
      typeof message.png !== 'string' || message.png.length > MAX_PNG_LENGTH ||
      !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(message.png)) return
  const project = readArtworkProject(message.project)
  if (message.project !== undefined && !project) return
  return { png: message.png, alt: message.alt.trim() || '图片转公式配图', project }
}
