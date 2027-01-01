import type { SearchMeaning } from './search-core.js'
export function queryVector(value: unknown): Float32Array | null
export function meaningForQuery(dir: string, query: string, args: { vector: ArrayLike<number>; embedKind: string }, probe?: ArrayLike<number> | null, prefixes?: { query: string; text: string } | null): SearchMeaning
