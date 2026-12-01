import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { openChecklist } from '../src/main/database/checklist.ts'
import { checklistRequest } from '../src/shared/checklist.ts'

function run(args: string[]) {
  const [action, kind, scope, ownerId, id, previous, text] = args
  const owner = { kind, scope, id: ownerId }
  const request = checklistRequest.parse(
    action === 'add' ? { action, owner, text: id } :
    action === 'rename' ? { action, owner, id, previous, text } :
    action === 'set' && (previous === 'done' || previous === 'open') ? { action, owner, id, done: previous === 'done' } :
    action === 'remove' ? { action, owner, id, previous } : { action, owner }
  )
  const expected = { list: 4, add: 5, rename: 7, set: 6, remove: 6 }
  if (args.length !== expected[request.action]) throw new Error('Wrong number of arguments.')
  return request
}

try {
  const [flag, path, ...args] = process.argv.slice(2)
  if (flag !== '--db' || !path || !statSync(path).isFile()) throw new Error('Use --db with an existing Workbench database.')
  const request = run(args)
  const db = new DatabaseSync(path, { timeout: 5000, readOnly: request.action === 'list' })
  try {
    const result = openChecklist(db)(request)
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    if (result.status === 'conflict') process.exitCode = 2
  } finally {
    db.close()
  }
} catch {
  process.stderr.write('Usage: node tools/checklist.ts --db PATH list|add|rename|set|remove KIND SCOPE OWNER_ID [ITEM_ID] [ARGS]\n')
  process.stderr.write('Arguments: add TEXT, rename ITEM_ID PREVIOUS_TEXT NEW_TEXT, set ITEM_ID done|open, remove ITEM_ID PREVIOUS_TEXT.\n')
  process.stderr.write('Check that Workbench has opened this database and the command uses the copied checklist reference.\n')
  process.exitCode = 1
}
