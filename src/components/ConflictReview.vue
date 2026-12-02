<script setup lang="ts">
import { computed } from 'vue'
import type { Conflict, FieldConflict } from '../core/types'
import { rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'

const props = defineProps<{ conflicts: Conflict[]; names: (id: string) => string }>()
const app = useWorkspace()
const editable = computed(() => app.state.role === 'operator')
const fieldEntries = computed(() => props.conflicts.filter((entry): entry is FieldConflict => entry.kind === 'field'))
const deleteEntries = computed(() => props.conflicts.filter(entry => entry.kind === 'delete'))

function chosen(entry: FieldConflict, slot: string) {
  return entry.chosen[slot]
}
function choose(entry: Conflict, slot: string, choice: 'left' | 'right' | 'keep' | 'delete') {
  const error = workspace.choose(entry.id, slot, choice)
  if (error) console.log('choose error', error)
}
function settle(entry: Conflict) {
  workspace.resolve(entry.id)
}
const missing = (entry: FieldConflict) => entry.details.filter(detail => !entry.chosen[detail.slot]).length
</script>

<template>
  <section class="panel review-panel">
    <div class="review-head"><h2>待核对记录</h2><small>{{ conflicts.length }} 条 · 定下来前不参与配箱</small></div>
    <p class="review-hint">左边是本机说法，右边是对方说法。删改相撞或同一项填了两个值，两边的说法都原样保留，选定后才并回记录。</p>
    <ul class="review-list">
      <li v-for="entry in conflicts" :key="entry.id" class="review-row">
        <div class="review-title">
          <strong>{{ entry.name }}</strong>
          <StatusPill :tone="entry.kind === 'delete' ? 'warn' : 'neutral'">{{ entry.kind === 'delete' ? '删改相撞' : '同一项两个值' }}</StatusPill>
          <small>{{ rowTime(entry.at) }}</small>
        </div>
        <template v-if="entry.kind === 'delete'">
          <p class="review-text">
            本机{{ entry.oursDeletes ? '选择删除' : '保留' }}，对方{{ entry.theirsDeletes ? '选择删除' : '保留' }}。
            <template v-if="entry.ours">本机版本：{{ entry.ours.name }}。</template>
            <template v-if="entry.theirs">对方版本：{{ entry.theirs.name }}。</template>
          </p>
          <div class="review-picks delete-picks">
            <label><input type="radio" name="'delete-' + entry.id" :checked="entry.chosen === 'keep'" :disabled="!editable" @change="choose(entry, '', 'keep')" />保留记录</label>
            <label><input type="radio" name="'delete-' + entry.id" :checked="entry.chosen === 'delete'" :disabled="!editable" @change="choose(entry, '', 'delete')" />确认删除</label>
          </div>
          <div class="actions action-row">
            <AppButton primary :disabled="!editable" @click="settle(entry)">定稿这条</AppButton>
            <small>{{ entry.chosen ? '已选' : '待决定' }}</small>
          </div>
        </template>
        <template v-else>
          <div class="review-picks" role="group" aria-label="分歧项">
            <div v-for="detail in entry.details" :key="detail.slot" class="review-item">
              <span class="review-label">{{ detail.label }}</span>
              <div class="review-sides">
                <button type="button" class="side" :aria-pressed="chosen(entry, detail.slot) === 'left'"
                  :disabled="!editable" :data-slot="detail.slot" data-side="left" @click="choose(entry, detail.slot, 'left')">{{ detail.left || '（空）' }}</button>
                <button type="button" class="side" :aria-pressed="chosen(entry, detail.slot) === 'right'"
                  :disabled="!editable" :data-slot="detail.slot" data-side="right" @click="choose(entry, detail.slot, 'right')">{{ detail.right || '（空）' }}</button>
              </div>
              <small>本机 · 对方 · {{ chosen(entry, detail.slot) === 'left' ? '选本机' : chosen(entry, detail.slot) === 'right' ? '选对方' : '未选' }}</small>
            </div>
          </div>
          <div class="actions action-row">
            <AppButton primary :disabled="!editable" @click="settle(entry)">定稿这条</AppButton>
            <small>{{ missing(entry) ? missing(entry) + ' 项待选' : '可以定稿' }}</small>
          </div>
        </template>
      </li>
    </ul>
    <p v-if="!editable">切换到录入员后可核对。</p>
  </section>
</template>
