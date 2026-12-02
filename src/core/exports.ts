import type { Handoff, Snapshot } from './types'
import { meta } from './workspace'

export function exportHandoff(run: Snapshot, handoff?: Handoff) {
  const text = JSON.stringify({ workspace: meta.title, run, handoff: handoff ?? null }, null, 2)
  saveFile(meta.slug + '-' + run.id.slice(0, 8) + '.json', text)
}

/** 导出记录表。文件名带站点短名，方便两台电脑区分各自导出。 */
export function exportRecords(text: string, at: string) {
  saveFile(meta.slug + '-records-' + at.replace(/[-:T]/g, '').slice(0, 14) + '.json', text)
}

function saveFile(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 读取导入文件。文件内容来自另一台电脑，按不可信数据解析，失败时给出可读提示。 */
export async function readJsonFile(file: File): Promise<unknown> {
  const text = await file.text()
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
