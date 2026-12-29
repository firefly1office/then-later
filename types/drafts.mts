import { saveDraft, readDraft, listHistory } from '../packages/drafts/index.js'

const saved = saveDraft('sample', { scopeKey: 21, itemId: 37n, text: '第一版', baseRevision: 0 })
if (saved.ok) saved.itemId.trim()
const got = readDraft('sample', { scopeKey: '21', itemId: 37 })
if (got.ok) got.text?.trim()
const list = listHistory('sample', { scopeKey: 21, itemId: '37' })
if (list.ok) list.versions[0].revision.toFixed()
// @ts-expect-error 对象转成文字会把不同的东西混成一个，不收
readDraft('sample', { scopeKey: {}, itemId: 'a' })
// @ts-expect-error 布尔值也不收
readDraft('sample', { scopeKey: true, itemId: 'a' })
