/** snapshotTree 默认不排除路径。读库需要 32 字节 Buffer，密钥、日志或副本校验失败会抛错。 */
export { readClosedVault, snapshotRelevantFiles, snapshotTree, vaultFiles } from '../index.js'
