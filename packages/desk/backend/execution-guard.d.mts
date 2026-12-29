/** 未配置 trustDir 时直接运行回调，否则检查授权和调度状态。回调异常会使 Promise 拒绝。 */
export { createExecutionGuard } from '../index.js'
