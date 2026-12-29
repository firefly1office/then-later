/** Electron 未就绪或沙箱关闭时抛 unavailable。8 秒内未就绪会关闭，ready 解析为 false。 */
export function openDesk(onClose: () => void): { ready: Promise<boolean>; close(): void }
