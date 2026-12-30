import type { Inventory } from './inventory.js'
export { CATEGORIES, CATEGORY_LABELS, KNOWN_FILES, classifyName, classifyEntry, inventory } from './inventory.js'
export type { FileCategory, Inventory, InventoryFile } from './inventory.js'

/** 体检报告格式版本 */
export const VERSION: 1
/** 经历主文件名 */
export const RECORDS_FILE: 'self-experience.jsonl'
/** 体检要看的 7 个文件：经历主文件 + 六类事件 */
export const FILES: readonly string[]

export interface DoctorCheck {
  name: string
  ok: boolean
  /** 只有文件名、行数、id 和错误码，不带任何正文 */
  detail: string
  badLines?: Record<string, number>
}

export interface DoctorReport {
  version: 1
  dir: string
  at: string
  ok: boolean
  checks: DoctorCheck[]
  /** 0.41 起：不算失败的提醒（想象抽屉文件超过提醒线，只给大小；旧副本和临时残留给出文件名或路径及处理提示） */
  notices: string[]
  /** 目录里每个文件属于哪一类、多大（「文件分类」那一项的明细） */
  inventory: Pick<Inventory, 'files' | 'unknown' | 'links' | 'totals'>
}

/** 对一个记忆目录（self-experience.jsonl 所在那一层）跑一遍八项体检。不改数据（有 memory.sqlite 时 SQLite 关库可能合并 -wal，内容不变）。 */
export function runDoctor(dir: string): DoctorReport
/** 人读版本：一行一项，带 ✓ / ✗。传 runDoctor 原报告可选语言，JSON 读回的只有原文 */
export function renderReport(report: DoctorReport, opts?: { lang?: 'en' | 'zh' }): string
/**
 * 命令行入口：解析参数、打印、设置 process.exitCode 并返回它。
 * 0 全部通过 / 1 有一项没过 / 2 用法错误。opts.usage 只换用法说明。
 */
export function main(argv: string[], opts?: { usage?: string }): 0 | 1 | 2
