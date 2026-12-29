/** issue 需要授权对象。签发密钥默认随机生成 32 字节，传入时必须是至少 16 字节的 Buffer，非法时抛 TypeError。 */
export { createGrantRegistry, createEntryAuthority, environmentDigest, grantDigest } from '../index.js'
