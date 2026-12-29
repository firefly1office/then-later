/** 旧行可能漏写这些字段，也可能显式存了 null。 */
export type ReadFields<T, K extends keyof T> = Omit<T, K> & { [P in K]?: T[P] | null }
