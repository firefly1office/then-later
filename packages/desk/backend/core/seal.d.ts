/** key 必须是 32 字节的 Node Buffer，scope 不能为空，否则抛 TypeError。解封时格式或认证失败会抛错。 */
export { seal, unseal } from '../../index.js'
