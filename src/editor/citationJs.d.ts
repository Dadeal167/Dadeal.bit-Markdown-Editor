declare module '@citation-js/core' {
  export class Cite {
    constructor(data: string | Record<string, unknown>[], options?: { forceType?: string })
    data: Record<string, unknown>[]
    format(type: 'bibtex'): string
  }
}
declare module '@citation-js/plugin-bibtex'
