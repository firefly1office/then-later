/** 持久授权需先 activate，重复激活、过期或重复使用 nonce 会抛错。守卫检查失败返回 forbidden。 */
export { createPersistentTrust, createGrantExecutionGuard } from '../index.js'
