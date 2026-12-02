import { fields } from '../domain/records'
import type {
  Conflict, ConflictDetail, DeleteConflict, DrawnRecord, FieldConflict, InputValue,
  Item, RecordBundle, State, Tombstone,
} from './types'

const sideSlots = ['name', 'group', 'note', ...fields.map(field => field.key)] as const
const labels = new Map(fields.map(field => [field.key, field.label]))

export function slotLabel(slot: string) {
  return slot === 'name' ? '记录名称' : slot === 'group' ? '记录分组' : slot === 'note' ? '备注' : labels.get(slot) ?? slot
}

const text = (v: InputValue | undefined) => String(v ?? '')
const same = (a: InputValue | undefined, b: InputValue | undefined) => text(a) === text(b)
const clone = (item: Item): Item => ({ id: item.id, name: item.name, group: item.group, values: { ...item.values }, note: item.note })
const slotValue = (item: Item, slot: string): InputValue | undefined =>
  slot in item.values ? item.values[slot] : item[slot as 'name' | 'group' | 'note']

function setSlot(item: Item, slot: string, value: InputValue | undefined) {
  if (slot === 'name') item.name = String(value ?? item.name)
  else if (slot === 'group') item.group = String(value ?? item.group)
  else if (slot === 'note') item.note = String(value ?? '')
  else item.values[slot] = (value ?? '') as Item['values'][string]
}

function normalize(raw: unknown): Item | undefined {
  if (!raw || typeof raw !== 'object') return
  const source = raw as Partial<Item>
  if (typeof source.name !== 'string' || typeof source.group !== 'string') return
  const values = source.values && typeof source.values === 'object' ? source.values as Record<string, InputValue> : {}
  return {
    id: typeof source.id === 'string' ? source.id : '',
    name: source.name.trim(), group: source.group.trim(),
    values: { ...values }, note: typeof source.note === 'string' ? source.note : '',
  }
}

/** 读取从「余食与需求表」导出的记录包；旧版纯记录数组也能读入，只是不含删除声明。 */
export function parseBundle(raw: unknown): RecordBundle | undefined {
  if (Array.isArray(raw)) {
    const items = raw.map(normalize).filter((item): item is Item => Boolean(item))
    return items.length ? { kind: 'records', exportedAt: '', items, deletes: [], legacy: true } : undefined
  }
  if (!raw || typeof raw !== 'object') return
  const source = raw as Record<string, unknown>
  if (source.kind !== 'records' || !Array.isArray(source.items)) return
  const items = (source.items as unknown[]).map(normalize).filter((item): item is Item => Boolean(item))
  const deletes = Array.isArray(source.deletes)
    ? (source.deletes as unknown[]).flatMap(entry => {
      const row = entry as Partial<DrawnRecord>
      return typeof row?.id === 'string' ? [{ id: row.id, name: typeof row.name === 'string' ? row.name : '' }] : []
    })
    : []
  if (!items.length && !deletes.length) return
  return { kind: 'records', exportedAt: typeof source.exportedAt === 'string' ? source.exportedAt : '', items, deletes }
}

/** 导出当前记录表，并带上本机对其他电脑做过的删除声明。 */
export function recordsBundle(state: State, exportedAt: string): RecordBundle {
  return {
    kind: 'records', exportedAt,
    items: state.items.map(clone),
    deletes: state.tombstones.map(row => ({ id: row.id, name: row.name })),
  }
}

function slotDetails(ours: Item, theirs: Item, only?: string[]): ConflictDetail[] {
  return sideSlots.flatMap(slot => {
    if (only && !only.includes(slot)) return []
    const left = slotValue(ours, slot), right = slotValue(theirs, slot)
    return same(left, right) ? [] : [{ slot, label: slotLabel(slot), left: left ?? '', right: right ?? '' }]
  })
}

const fieldConflict = (at: string, ours: Item, theirs: Item, merged: Item, only?: string[]): FieldConflict | undefined => {
  const details = slotDetails(merged, theirs, only)
  return details.length ? { id: ours.id, kind: 'field', name: ours.name, at, other: clone(theirs), merged: clone(merged), details, chosen: {} } : undefined
}

const deleteConflict = (
  at: string, id: string, name: string, oursDeletes: boolean, theirsDeletes: boolean, ours?: Item, theirs?: Item,
): DeleteConflict => ({ id, kind: 'delete', name, at, oursDeletes, theirsDeletes, ours: ours && clone(ours), theirs: theirs && clone(theirs) })

/**
 * 两边都有的记录按项合并：只在一方改过的项直接采纳，
 * 两边都改到同一项的放进 clashes，不自动取舍。
 */
export function mergeCommon(ours: Item, theirs: Item, base: Item | undefined) {
  const merged = clone(ours)
  const clashes: string[] = []
  for (const slot of sideSlots) {
    const mine = slotValue(ours, slot), other = slotValue(theirs, slot)
    const was = base ? slotValue(base, slot) : undefined
    if (same(mine, other)) continue
    const weChanged = base ? !same(mine, was) : true
    const theyChanged = base ? !same(other, was) : true
    if (!weChanged) setSlot(merged, slot, other) // 只有对方改过
    else if (theyChanged) clashes.push(slot) // 两边都改过：留待核对
  }
  return { merged, clashes }
}

export type MergePlan = {
  items: Item[]
  base: Record<string, Item>
  tombstones: Tombstone[]
  pending: Conflict[]
  added: string[]
  updated: string[]
  removed: string[]
}

/**
 * 合并一份记录包：
 * 各自新增的都留下；同一条记录改了不同项就都采纳；
 * 删改相撞或同一项填了两个值，保留两边说法，定下来前那条不参与配箱。
 */
export function mergeRecords(current: State, bundle: RecordBundle, at: string): MergePlan {
  const ours = new Map(current.items.map(item => [item.id, item]))
  const theirs = new Map(bundle.items.map(item => [item.id, item]))
  const deleted = new Map(bundle.deletes.map(row => [row.id, row]))
  const plan: MergePlan = {
    items: [], base: { ...current.base }, tombstones: current.tombstones.map(row => ({ ...row, item: clone(row.item) })),
    pending: [], added: [], updated: [], removed: [],
  }
  const tombstone = (id: string, name: string, item: Item) => {
    plan.tombstones = plan.tombstones.filter(row => row.id !== id)
    plan.tombstones.push({ id, name, item: clone(item), at })
  }
  const dropTombstone = (id: string) => { plan.tombstones = plan.tombstones.filter(row => row.id !== id) }

  for (const [id, mine] of ours) {
    const other = theirs.get(id)
    if (other && deleted.has(id)) { // 一边还带着、一边已删：保留说法等待核对
      const entry = deleteConflict(at, id, mine.name, false, true, mine, other)
      if (entry) plan.pending.push(entry)
      plan.items.push(clone(mine))
      continue
    }
    if (other) {
      const { merged, clashes } = mergeCommon(mine, other, bundle.legacy ? undefined : current.base[id])
      const entry = clashes.length ? fieldConflict(at, mine, other, merged, clashes) : undefined
      if (entry) plan.pending.push(entry)
      // 有分歧就不用合并后的版本刷新基准，见函数末尾说明。
      else if (!bundle.legacy) plan.base[id] = clone(merged)
      plan.items.push(merged)
      continue
    }
    if (!deleted.has(id)) { // 对方既没带也没删：留在我方（新记录，或旧版导出无法判断）
      plan.items.push(clone(mine))
      continue
    }
    // 对方删掉了这条记录；本方若也改过就是删改相撞（基准里没有说明是双方新记录，也算改过）。
    if (!bundle.legacy && (current.base[id] ? changedSlots(current.base[id], mine).length : true)) {
      plan.pending.push(deleteConflict(at, id, mine.name, false, true, mine))
      plan.items.push(clone(mine))
      continue
    }
    tombstone(id, mine.name, mine)
    delete plan.base[id]
    plan.removed.push(id)
  }

  for (const [id, other] of theirs) {
    if (ours.has(id)) continue
    const gone = current.tombstones.find(row => row.id === id)
    if (gone) {
      // 本机删过、对方却带着改动：删改相撞，先恢复记录等待核对。
      if (changedSlots(gone.item, other).length) {
        plan.pending.push(deleteConflict(at, id, other.name, true, false, gone.item, other))
        plan.items.push(clone(gone.item))
        dropTombstone(id)
      } else {
        plan.removed.push(id) // 对方没动过，删除声明继续有效
      }
      continue
    }
    if (deleted.has(id)) continue
    plan.items.push(clone(other))
    plan.base[id] = clone(other)
    plan.added.push(id)
  }

  for (const id of deleted.keys()) { // 双方都删掉的记录
    if (ours.has(id) || theirs.has(id) || !current.base[id]) continue
    tombstone(id, current.base[id].name, current.base[id])
    delete plan.base[id]
    plan.removed.push(id)
  }

  // 待核对项不刷新基准：基准仍是双方上次一致的版本，
  // 这样下一批导出仍会判成两边都改过，不会在核对前悄悄选取一方。
  return plan
}

function changedSlots(from: Item | undefined, item: Item) {
  if (!from) return sideSlots.slice()
  return sideSlots.filter(slot => !same(slotValue(from, slot), slotValue(item, slot)))
}

/**
 * 核对进行中又改了某条待核对记录：拿最新内容重新核对。
 * 只有一边改过的项按合并规则直接采纳，两边仍改到同一项的留在分歧里；
 * 左右值没变的项保留之前的选择。
 */
export function updatePending(pending: Conflict[], item: Item, base: Item | undefined) {
  const next: Conflict[] = []
  let applied = false
  for (const entry of pending) {
    if (entry.id !== item.id || entry.kind !== 'field' || applied) { next.push(entry); continue }
    applied = true
    const { merged, clashes } = mergeCommon(item, entry.other, base)
    if (!clashes.length) continue // 两边已在所有项上一致，不再阻塞配箱
    const details = slotDetails(merged, entry.other, clashes)
    const chosen: FieldConflict['chosen'] = {}
    for (const [slot, pick] of Object.entries(entry.chosen)) {
      const before = entry.details.find(detail => detail.slot === slot)
      const now = details.find(detail => detail.slot === slot)
      if (before && now && same(before.left, now.left) && same(before.right, now.right)) chosen[slot] = pick
    }
    next.push({ ...entry, name: merged.name, merged: clone(merged), details, chosen })
  }
  return next
}

/** 本机删除记录时同步待核对项：删改相撞里改选删除。 */
export function removePending(pending: Conflict[], id: string, ours: Item): Conflict[] {
  return pending.map(entry => {
    if (entry.id !== id) return entry
    if (entry.kind === 'delete') return { ...entry, oursDeletes: true, ours: clone(ours), chosen: undefined }
    return entry
  })
}
