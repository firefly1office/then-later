import type { vault as openVault } from '../../index.js'

/** key 为 32 字节 Node Buffer。目录或密钥不合格、库不一致时抛 unavailable。fault 默认不操作。 */
export function vault(options: Parameters<typeof openVault>[0] & { fault?: (phase: string) => void }): ReturnType<typeof openVault>
