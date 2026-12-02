import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { mergeRecords, removePending, updatePending } from './merge'
import { readState, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import type { Conflict, FieldConflict, Item, Parameters, RecordBundle, Role, State, Tombstone } from './types'

const clone = <T>(value: T): T => structuredClone(value)
const initial = (): State => ({
  items: clone(seedRecords), runs: [], handoffs: [], role: 'operator',
  base: Object.fromEntries(seedRecords.map(item => [item.id, clone(item)])),
  tombstones: [], pending: [], receipts: [],
})

function receiptKey(bundle: RecordBundle) {
  const text = JSON.stringify([bundle.items, bundle.deletes])
  let hash = 5381
  for (let index = 0; index < text.length; index++) hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0
  return `${bundle.exportedAt}|${bundle.items.length}|${bundle.deletes.length}|${hash >>> 0}`
}

export function pendingIds(state: State) {
  return state.pending.filter(entry => itemOf(state, entry.id)).map(entry => entry.id)
}

function itemOf(state: State, id: string) {
  return state.items.find(item => item.id === id)
}

function slotValue(item: Item, slot: string) {
  return slot in item.values ? item.values[slot] : item[slot as 'name' | 'group' | 'note']
}

function pick(conflict: FieldConflict, item: Item, slot: string, choice: 'left' | 'right') {
  const value = choice === 'left' ? slotValue(item, slot) : slotValue(conflict.other, slot)
  if (slot === 'name') item.name = String(value ?? item.name)
  else if (slot === 'group') item.group = String(value ?? item.group)
  else if (slot === 'note') item.note = String(value ?? '')
  else item.values[slot] = value as Item['values'][string]
}

export function createWorkspace() {
  let current: State = readState() ?? initial()
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    pendingIds: () => pendingIds(current),
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) {
        const created = { ...item, id: crypto.randomUUID() }
        // 新建即视为本机改过，下一次合并不会把别人的删除声明套到它身上。
        return commit({ ...current, items: [...current.items, created] })
      }
      const items = current.items.map(existing => existing.id === item.id ? item : existing)
      // 待核对记录被改动时，拿最新内容重新核对。
      return commit({ ...current, items, pending: updatePending(current.pending, item, current.base[item.id]) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const removed = itemOf(current, id)
      if (!removed) return ''
      const tombstone: Tombstone = { id, name: removed.name, item: clone(removed), at: new Date().toISOString() }
      const tombstones = [...current.tombstones.filter(row => row.id !== id), tombstone]
      return commit({
        ...current, items: current.items.filter(item => item.id !== id), tombstones,
        pending: removePending(current.pending, id, removed),
      })
    },
    merge(bundle: RecordBundle, at: string) {
      if (current.role !== 'operator') return '请切换到录入员再合并记录。'
      const key = receiptKey(bundle)
      if (current.receipts.includes(key)) return '这批导出记录已经合并过，无需重复导入。'
      const plan = mergeRecords(current, bundle, at)
      const pending: Conflict[] = rewritePending(current.pending, plan.pending)
      // 已存下的演算快照是当时的记录，不随合并改写；新的配箱按合并后的记录计算。
      return commit({
        ...current, items: plan.items, base: plan.base, tombstones: plan.tombstones,
        pending, receipts: [key, ...current.receipts].slice(0, 50),
      })
    },
    choose(id: string, slot: string, choice: 'left' | 'right' | 'keep' | 'delete') {
      if (current.role !== 'operator') return '请切换到录入员核对记录。'
      const pending = current.pending.map(entry => {
        if (entry.id !== id) return entry
        if (entry.kind === 'delete') return { ...entry, chosen: choice === 'delete' ? 'delete' as const : 'keep' as const }
        return { ...entry, chosen: { ...entry.chosen, [slot]: choice === 'right' ? 'right' as const : 'left' as const } }
      })
      return commit({ ...current, pending })
    },
    resolve(id: string) {
      if (current.role !== 'operator') return '请切换到录入员核对记录。'
      const entry = current.pending.find(row => row.id === id)
      if (!entry) return '这条待核对记录已经处理过。'
      if (entry.kind === 'delete') {
        if (!entry.chosen) return '请先决定保留还是删除。'
        if (entry.chosen === 'keep') {
          const kept = itemOf(current, id)
          if (!kept) return '这条记录已经不存在，请重新合并导出记录。'
          return commit({ ...current, pending: current.pending.filter(row => row.id !== id), base: { ...current.base, [id]: clone(kept) } })
        }
        const removed = itemOf(current, id) ?? entry.ours ?? entry.theirs
        if (!removed) return commit({ ...current, pending: current.pending.filter(row => row.id !== id) })
        const tombstone: Tombstone = { id, name: removed.name, item: clone(removed), at: new Date().toISOString() }
        const base = { ...current.base }
        delete base[id]
        return commit({
          ...current, items: current.items.filter(item => item.id !== id), base, pending: current.pending.filter(row => row.id !== id),
          tombstones: [...current.tombstones.filter(row => row.id !== id), tombstone],
        })
      }
      const item = itemOf(current, id)
      if (!item) return '这条记录已经不存在，请重新合并导出记录。'
      const missing = entry.details.filter(detail => !entry.chosen[detail.slot])
      if (missing.length) return `还有 ${missing.length} 项没有选定，请先逐项选择。`
      const resolved: Item = { ...item, name: item.name, group: item.group, note: item.note, values: { ...item.values } }
      // 先把合并时已直接采纳的项写上，再按核对结果覆盖分歧项。
      if (entry.merged) for (const slot of ['name', 'group', 'note', ...Object.keys(entry.merged.values)]) pick({ ...entry, other: entry.merged }, resolved, slot, 'right')
      for (const detail of entry.details) pick(entry, resolved, detail.slot, entry.chosen[detail.slot])
      const error = validateFields(fields, resolved.values)
      if (error) return error
      const items = current.items.map(row => row.id === id ? resolved : row)
      return commit({
        ...current, items, pending: current.pending.filter(row => row.id !== id),
        base: { ...current.base, [id]: clone(resolved) },
      })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const hidden = new Set(pendingIds(current))
      const items = current.items.filter(item => selected.includes(item.id) && !hidden.has(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
  }
}

/**
 * 合并遇到同一条记录的删改相撞时，先把本机之前已核完的进度清掉再重开核对。
 */
function rewritePending(previous: Conflict[], incoming: Conflict[]) {
  const fresh = new Map(incoming.map(entry => [entry.id, entry]))
  const kept = previous.filter(entry => !fresh.has(entry.id))
  for (const entry of fresh.values()) {
    const old = previous.find(row => row.id === entry.id)
    if (!old || old.kind !== entry.kind) continue
    if (entry.kind === 'delete' && old.kind === 'delete') entry.chosen = old.chosen
    if (entry.kind === 'field' && old.kind === 'field') {
      for (const detail of entry.details) {
        const before = old.details.find(row => row.slot === detail.slot)
        if (before && String(before.left) === String(detail.left) && String(before.right) === String(detail.right)) {
          const choice = old.chosen[detail.slot]
          if (choice) entry.chosen[detail.slot] = choice
        }
      }
    }
  }
  return [...kept, ...incoming]
}

export const workspace = createWorkspace()
