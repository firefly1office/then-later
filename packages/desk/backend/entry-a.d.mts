import type { WorkAction } from './contracts.mjs'
import type { DeskCode } from './core/codes.js'

export const introA: string
export const toolsA: Array<{
  name: WorkAction
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, { type: 'string' | 'integer'; description: string; minimum?: number; enum?: string[] }>
    required: string[]
    additionalProperties: false
  }
}>
export const errorsA: Record<DeskCode | 'unresolved', string>
/** 固定首屏的 JSON 字符串。 */
export function entryA(): string
