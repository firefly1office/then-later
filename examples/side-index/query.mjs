// 问的就是一个字，才按一个字找：光一个字；这个字后面跟着「呢」；前头有「还记得」「说说」「上次」这类说法。
// 「好吧」「走吧」是应声，「酒吧」「网吧」是词，都照原话找，不缩成一个字。应声和虚词自己也不算一个话题。
const ASK = '(?:你?还?记得|说说|聊聊)(?:那次|上次)?|那次|上次', END = '[？?！!。]*$'
const ALONE = new RegExp(`^(\\p{Script=Han})呢?${END}`, 'u'), ASKED = new RegExp(`^(?:${ASK})(\\p{Script=Han})[呢吗呀啊]?${END}`, 'u')
const NOT_A_TOPIC = new Set('好行对是嗯哦噢啊呀吧吗呢嘛啦的了在来去走要能会可不没有我你他她它')
export function plan(query, limit = 5) {
  const q = query.trim(), asked = (ALONE.exec(q) ?? ASKED.exec(q))?.[1], single = asked && !NOT_A_TOPIC.has(asked) ? asked : ''
  return { q: single || query, options: { limit, minOverlap: single ? 0 : 1 } }
}
