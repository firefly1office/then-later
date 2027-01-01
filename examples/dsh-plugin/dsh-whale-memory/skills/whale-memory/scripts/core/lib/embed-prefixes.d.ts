export interface EmbedPrefixes { query: string; text: string }
export function checkPrefixes(value: unknown): EmbedPrefixes | null
export function samePrefixes(a: Partial<EmbedPrefixes> | null | undefined, b: Partial<EmbedPrefixes>): boolean
export function readEmbedPrefixes(env?: Record<string, string | undefined>): EmbedPrefixes
