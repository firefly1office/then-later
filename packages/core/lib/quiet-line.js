// 按意思开口的门槛，由库自己定：拿 100 句平常闲话去撞这一问看得见的每一段，每句取最像的那个分，从高到低取第 2 个。
// 也就是说，平常说一百句不相干的话，顶多一两句会误开口；换库、换模型都不用人来调。记忆太少时第 2 个偏松，取第 1 个。
// 每段对这 100 句的相似度只留在进程里，不落盘：撤回了的事，不能从门槛里还看得出痕迹。
import { dot } from './vector-file.js'

const KEEP = 20000
const near = new Map()

/** passages 是 [{ key, vector }]，calm 是 100 句闲话的向量，都已归一。identity 认得出是哪个模型、哪一批闲话。一段都没有就永远过不了。 */
export function quietLine(passages, calm, { identity, small }) {
  if (!passages.length) return Infinity
  const top = new Float32Array(calm.length).fill(-Infinity)
  for (const { key, vector } of passages) {
    const name = identity + '\n' + key
    let values = near.get(name)
    if (!values) {
      if (near.size >= KEEP) near.clear()
      values = Float32Array.from(calm, (line) => dot(line, vector))
      near.set(name, values)
    }
    for (let i = 0; i < top.length; i++) if (values[i] > top[i]) top[i] = values[i]
  }
  return top.sort().at(small ? -1 : -2)
}
