import type { Experience, AsOf } from './self-experience.js'
export type Layer = 'working' | 'episodic' | 'reflective' | 'then' | 'later'
export interface LayerOptions {
  layer?: Layer | 'all'
  backend?: 'file' | 'sqlite'
  asOf?: AsOf
  allows?: (row: Experience) => boolean
}
export const layers: Layer[]
export function resolveRecallLayer(query: string, layer?: Layer | 'all', context?: string): Layer | 'all'
export function visibleEvents(dir: string, options?: LayerOptions): Experience[]
export function readLayers(dir: string, options?: LayerOptions): Array<{
  id: string
  sourceIds: string[]
  /** 补记的旧事：事情是哪天的 */
  happened?: string
  /** 宿主标了是对方说的 */
  speaker?: 'user'
  fields: Array<{ layer: Layer; source: string; text: string; at: string }>
}>

import type { ReadExperience } from './self-experience.js'
import type { ReadFields } from './read-fields.js'
type LayerRow = ReturnType<typeof readLayers>[number]
export type ReadLayer = Omit<LayerRow, 'fields'> & { fields: Array<ReadFields<LayerRow['fields'][number], 'at'>> }
export type ReadLayerOptions = Omit<LayerOptions, 'allows'> & { allows?: (row: ReadExperience) => boolean }
export interface LayerReader {
  visibleEvents(dir: string, options?: ReadLayerOptions): ReadExperience[]
  readLayers(dir: string, options?: ReadLayerOptions): ReadLayer[]
}
