const MAX_STATE_LENGTH = 256 * 1024
const MAX_PNG_LENGTH = 6 * 1024 * 1024
const stateEncoder = new TextEncoder()

export interface SavedPlot {
  state: string
  png: string
}

export function isPlotState(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > MAX_STATE_LENGTH ||
      stateEncoder.encode(value).byteLength > MAX_STATE_LENGTH) return false
  try {
    const state = JSON.parse(value)
    return state?.version === 1 && Array.isArray(state.objects) &&
      Boolean(state.options && typeof state.options === 'object' &&
        state.view && typeof state.view === 'object')
  } catch {
    return false
  }
}

export function isSavedPlot(message: Record<string, unknown>): message is Record<string, unknown> & SavedPlot {
  return isPlotState(message.state) && typeof message.png === 'string' && message.png.length <= MAX_PNG_LENGTH &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(message.png)
}

export function decodePlotTitle(encoded: string | undefined): string {
  if (!encoded || encoded.length > 9 * MAX_STATE_LENGTH) return ''
  try {
    const state = decodeURIComponent(encoded)
    return isPlotState(state) ? state : ''
  } catch {
    return ''
  }
}
