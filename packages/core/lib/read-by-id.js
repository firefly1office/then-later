import { localDay } from './as-of.js'
import { renderTwoPart } from './self-experience.js'

// 只接收 readTimeline 已按编号、时间和封存状态筛过的这一行。
// 仅投影后记契约里的字段，旧行附带的其他内容不进回执。
export function readByIdDetails(row, { lang, includeSealed } = {}) {
  const laterDetails = row.later.map(note => {
    const at = typeof note.at === 'string' ? note.at : null
    return {
      at,
      day: typeof note.day === 'string' && note.day ? note.day : localDay(at) || null,
      thought: typeof note.thought === 'string' ? note.thought : '',
      reason: typeof note.reason === 'string' ? note.reason : '',
      feeling: Array.isArray(note.feeling) ? note.feeling.filter(word => typeof word === 'string') : []
    }
  })
  const view = renderTwoPart({ ...row, later: laterDetails }, { lang, includeSealed, allLater: true })
  return { view, laterDetails: view ? laterDetails : [] }
}
