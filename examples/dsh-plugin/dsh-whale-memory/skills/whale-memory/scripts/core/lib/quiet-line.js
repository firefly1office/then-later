// 按意思开口的门槛，由库自己定：拿 100 句平常闲话去撞这一问看得见的每一段，每句取最像的那个分，从高到低取第 2 个。
// 也就是说，平常说一百句不相干的话，顶多一两句会误开口；换库、换模型都不用人来调。记忆太少时第 2 个偏松，取第 1 个。
// 每段对这 100 句的相似度只留在进程里，不落盘：撤回了的事，不能从门槛里还看得出痕迹。
import { dot } from './vector-file.js'

const KEEP = 20000
let near = new Map()

/**
 * lists 是几列 [{ key, vector }]，一列定一条线（原文一条、线索一条）；calm 是 100 句闲话的向量，都已归一。
 * identity 认得出是哪个模型、哪一批闲话。一段都没有的那列，线是 Infinity，永远过不了。
 */
export function quietLines(lists, calm, { identity, small }) {
  const nameOf = key => identity + '\n' + key
  const lines = lists.map(passages => {
    if (!passages.length) return Infinity
    const top = new Float32Array(calm.length).fill(-Infinity)
    for (const { key, vector } of passages) {
      const name = nameOf(key)
      // 同一段字也会重新算（先前只算了开头的），头尾两个数对不上就是换过了
      const first = vector[0], last = vector[vector.length - 1]
      let kept = near.get(name)
      if (!kept || kept.first !== first || kept.last !== last) near.set(name, kept = { first, last, values: Float32Array.from(calm, (line) => dot(line, vector)) })
      const { values } = kept
      for (let i = 0; i < top.length; i++) if (values[i] > top[i]) top[i] = values[i]
    }
    return top.sort().at(small ? -1 : -2)
  })
  // 攒多了只留这一问用到的。库再大，库没变时下一问都不用重算
  if (near.size > KEEP) near = new Map(lists.flat().map(({ key }) => [nameOf(key), near.get(nameOf(key))]))
  return lines
}
