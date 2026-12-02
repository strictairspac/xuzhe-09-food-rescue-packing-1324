<script setup lang="ts">
import { computed, ref } from 'vue'
import { meta } from '../core/workspace'
import { exportRecords, readJsonFile } from '../core/exports'
import { groupNames, matchingRecords } from '../core/records'
import { parseBundle, recordsBundle } from '../core/merge'
import { emptyRecord } from '../core/validation'
import type { Item } from '../core/types'
import { fields } from '../domain/records'
import { useWorkspace, workspace } from '../store'
import SectionHead from '../components/SectionHead.vue'
import RecordTable from '../components/RecordTable.vue'
import RecordEditor from '../components/RecordEditor.vue'
import ConflictReview from '../components/ConflictReview.vue'

const app = useWorkspace()
const query = ref('')
const group = ref('')
const edited = ref<Item>()
const notice = ref('')
const fileInput = ref<HTMLInputElement>()
const editable = computed(() => app.state.role === 'operator')
const canExport = computed(() => app.state.role === 'operator' || app.state.role === 'reader')
const visible = computed(() => matchingRecords(app.state.items, query.value, group.value))
const pendingIds = computed(() => workspace.pendingIds())
const pending = computed(() => app.state.pending.filter(entry => app.state.items.some(item => item.id === entry.id)))
const pendingName = (id: string) => app.state.items.find(item => item.id === id)?.name ?? id

function openMerge() {
  notice.value = ''
  if (!editable.value) { notice.value = '请切换到录入员再合并记录。'; return }
  fileInput.value?.click()
}

async function mergeFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const bundle = parseBundle(await readJsonFile(file))
  if (!bundle) { notice.value = '无法读取这份文件，请选择「余食与需求表」导出的记录包。'; return }
  const error = workspace.merge(bundle, new Date().toISOString())
  if (error) { notice.value = error; return }
  const waiting = workspace.pendingIds().length
  notice.value = `已合并 ${file.name}。${waiting ? `${waiting} 条记录待核对，核对前不参与配箱。` : '没有待核对项。'}`
}

function exportList() {
  if (!canExport.value) { notice.value = '复核员仅可导出签发凭证，记录表请切换到录入员或访客导出。'; return }
  const at = new Date().toISOString()
  exportRecords(JSON.stringify(recordsBundle(app.state, at), null, 2), at)
  notice.value = '已导出记录表，可带到另一台电脑合并导入。'
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[1]" hint="筛选本批资料，或与其他电脑导出的记录合并。合并时新增都保留、各项改动分别采纳；有分歧的记录核对前不参与配箱。">
      <div class="actions">
        <AppButton v-if="editable" primary @click="edited = emptyRecord(fields)">新增记录</AppButton>
        <AppButton v-if="editable" @click="openMerge">合并导出记录</AppButton>
        <AppButton v-if="canExport" @click="exportList">导出记录表</AppButton>
      </div>
    </SectionHead>
    <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="mergeFile" />

    <p v-if="notice" class="feedback" role="status">{{ notice }}</p>

    <ConflictReview v-if="pending.length" :conflicts="pending" :names="pendingName" />

    <section class="panel">
      <div class="filters">
        <label class="field"><span>搜索记录</span><input v-model="query" type="search" placeholder="名称、分组、备注或字段值" /></label>
        <label class="field"><span>分组</span><select v-model="group"><option value="">全部分组</option>
          <option v-for="name in groupNames(app.state.items)" :key="name">{{ name }}</option></select>
        </label>
        <small>{{ visible.length }} / {{ app.state.items.length }} 条<template v-if="pendingIds.length"> · {{ pendingIds.length }} 条待核对</template></small>
      </div>
      <RecordTable :items="visible" :fields="fields" :editable="editable" :pending="pendingIds" @edit="edited = $event" />
    </section>
    <RecordEditor v-if="edited && editable" :source="edited" :on-save="workspace.save" :on-remove="workspace.remove" @close="edited = undefined" />
  </main>
</template>
