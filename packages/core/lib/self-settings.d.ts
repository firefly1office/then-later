export const DEFAULTS: {
  ownTime: string
  voiceSoftLimitPerDay: number | null
  quietHours: string | null
  readingPerDay: number
  note: string
}

export type SelfSettings = typeof DEFAULTS & Record<string, unknown> & { updatedAt?: string }

export function load(dataDir: string): SelfSettings
/** 设置存上了、改动却没写进经历时，返回里多一项 experienceNotWritten 说明原因；它不会存进设置 */
export function save(dataDir: string, patch: Record<string, unknown>, reason?: string, opts?: { lang?: 'zh' | 'en' }): SelfSettings & { experienceNotWritten?: { code: string; error: string } }