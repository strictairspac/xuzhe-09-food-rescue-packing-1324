export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; pending?: string[]; result: Result }
export type Handoff = { runId: string; at: string; note: string }

// 合并导出记录时的待核对项。
export type ConflictDetail = { slot: string; label: string; left: InputValue; right: InputValue }
export type FieldConflict = {
  id: string; kind: 'field'; name: string; at: string
  // 合并时对方的版本，留作核对时「另一边的说法」。
  other: Item
  details: ConflictDetail[]
  // 核对进度：每个分歧项选一边，全部选完才能定稿。中断后照这里恢复。
  chosen: Record<string, 'left' | 'right'>
  // 已核对选定、两边原本已一致或没有被改动的项，定稿时一并写回。
  merged?: Item
}
// 删改相撞：oursDeletes 表示本机选了删除，theirsDeletes 表示对方选了删除。
export type DeleteConflict = {
  id: string; kind: 'delete'; name: string; at: string
  oursDeletes: boolean; theirsDeletes: boolean
  ours?: Item
  theirs?: Item
  chosen?: 'keep' | 'delete'
}
export type Conflict = FieldConflict | DeleteConflict

// 本机删掉的记录，导出记录表时作为删除声明带给对方。
export type Tombstone = { id: string; name: string; item: Item; at: string }
export type DrawnRecord = { id: string; name: string }
// 从「余食与需求表」导出的记录包。legacy 是旧版纯记录导出，不含删除声明。
export type RecordBundle = { kind: 'records'; exportedAt: string; items: Item[]; deletes: DrawnRecord[]; legacy?: boolean }

export type State = {
  items: Item[]
  runs: Snapshot[]
  handoffs: Handoff[]
  role: Role
  // 上次合并时双方一致的版本，用来判断哪些项只是本方改过。
  base: Record<string, Item>
  tombstones: Tombstone[]
  pending: Conflict[]
  // 已处理过的记录包（导出时间 + 内容摘要），重试同一批时不重复入账。
  receipts: string[]
}
