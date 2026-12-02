import { meta } from './workspace'
import type { State } from './types'

const key = meta.slug + ':workspace:v1'
const roles = ['operator', 'reviewer', 'reader']
const clone = <T>(value: T): T => structuredClone(value)

export function readState(): State | undefined {
  try {
    return normalizeState(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return undefined
  }
}

/**
 * 旧版只存 items/runs/handoffs/role。读入时补齐 base、tombstones、pending、receipts，
 * 并把已落盘的记录当成双方一致的起点。
 */
export function normalizeState(data: unknown): State | undefined {
  if (!data || typeof data !== 'object') return
  const source = data as Record<string, unknown>
  if (!Array.isArray(source.items) || !Array.isArray(source.runs) || !Array.isArray(source.handoffs)) return
  if (typeof source.role !== 'string' || !roles.includes(source.role)) return
  const items = source.items as State['items']
  const stored = source.base && typeof source.base === 'object' && !Array.isArray(source.base)
  return {
    items,
    runs: source.runs as State['runs'],
    handoffs: source.handoffs as State['handoffs'],
    role: source.role as State['role'],
    base: stored ? clone(source.base as State['base']) : Object.fromEntries(items.map(item => [item.id, clone(item)])),
    tombstones: Array.isArray(source.tombstones) ? source.tombstones as State['tombstones'] : [],
    pending: Array.isArray(source.pending) ? source.pending as State['pending'] : [],
    receipts: Array.isArray(source.receipts) ? source.receipts as State['receipts'] : [],
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}
