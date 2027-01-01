// 网页和导出命令共用。核心的错误码及原始中文保持不变。
const errors = {
  EXPERIENCE_UNREADABLE: 'Cannot read the experience file. Check file permissions.',
  SEAL_EVENTS_UNREADABLE: 'Cannot read the seal history.',
  EVENTS_UNREADABLE: 'Cannot read the event log.',
  STORE_BUSY: 'The store is busy. Try again shortly.',
  MEMORY_CHANGED: 'The library changed during the read. Try again.',
  ADMIN_BODY_TOO_LARGE: 'Request exceeds 65536 bytes.',
  INVALID_EXPERIENCE_KEY: 'Invalid experience ID.',
  ERASE_NEEDS_CURRENT_ID: 'Use the current experience ID to withdraw it.',
  ERASE_SHARED_ALIAS: 'A former ID has more than one possible owner. Check it before withdrawing.',
  ERASE_STORE_RECORD_UNCERTAIN: 'Cannot verify the ID of the stored experience.',
  ERASE_RETIRED_UNVERIFIED: 'The experience no longer matches its tombstone.',
  ERASE_TOMBSTONE_FAILED: 'Could not save the tombstone.',
  ERASE_ROLLBACK_FAILED: 'Withdrawal and rollback both failed. Stop writing and check the files.',
  ERASE_AUDIT_FAILED: 'The experience was withdrawn and its tombstone was written, but the audit entry could not be saved. Withdrawing it again will not add the entry. Check audit.jsonl and add the missing line by hand.',
  ERASE_IMPORT_INTERRUPTED: 'Finish recovering the interrupted import before withdrawing.',
  ERASE_UNSAID_ENTRY: 'This id belongs to the unsaid drawer and cannot be withdrawn here; nothing was changed. Use discardUnsaid instead: it will no longer be listed, while the written text remains in unsaid-events.jsonl.',
  ERASE_IMAGINED_ENTRY: 'This id belongs to the imagined drawer and cannot be withdrawn here; nothing was changed. Use letGoImagined instead: it will no longer be listed, while the written text remains in the drawer.',
  CONCURRENT_WRITE: 'A file changed. Stop other writers before trying again.'
}

const logs = {
  EXPERIENCE_CORRUPT: 'Experience file',
  SEAL_EVENTS_CORRUPT: 'Seal history',
  TOMBSTONES_CORRUPT: 'Tombstones',
  AUDIT_CORRUPT: 'Audit log',
  ADMIN_TOMBSTONES_CORRUPT: 'Tombstones',
  ADMIN_RECALL_CORRUPT: 'Recall events',
  ERASE_TOMBSTONES_CORRUPT: 'Tombstones',
  ERASE_RECORDS_CORRUPT: 'Experience file',
  ERASE_EVENTS_CORRUPT: 'Event log'
}

export function displayError(error, lang) {
  const message = String(error?.message || error)
  if (lang !== 'en') return message
  const code = error?.code
  if (code === 'INVALID_DATA_DIR') return message
  if (logs[code]) return logs[code] + ': invalid lines' + (error.bad ? ' (' + error.bad + ')' : '') + '. Back up the library and repair the file first.'
  if (errors[code]) return errors[code]
  // 导出路径检查和输入校验的错误没有独立的错误码。
  if (message.startsWith('Choose an output outside the memory directory')) return 'Choose an output outside the memory directory, without links to its files.'
  if (/^reason 太长/.test(message)) return 'The withdrawal reason is too long.'
  if (!/\p{Script=Han}/u.test(message)) return message
  return 'Could not complete the operation' + (code ? ' (' + code + ')' : '') + '. Check the input and the library files.'
}

export function withDisplayErrors(lang, read) {
  try { return read() } catch (error) {
    if (lang === 'en') error.message = displayError(error, lang)
    throw error
  }
}
