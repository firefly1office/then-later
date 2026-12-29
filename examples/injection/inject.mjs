// 注入的最小实现现已并入内核；这里保留薄壳，旧代码不用改。
import { injection } from 'then-later'
export const { surface, shouldInject, INJECTION_RULES } = injection
