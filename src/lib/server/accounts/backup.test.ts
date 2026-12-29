/** deploy/accounts/backup.sh with fake docker, age and rclone: what it runs, and that nothing is left behind. */
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const script = resolve('deploy/accounts/backup.sh')
let dir: string

const fake = (name: string, body: string) => {
  writeFileSync(join(dir, 'bin', name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls"\n${body}\n`)
  chmodSync(join(dir, 'bin', name), 0o755)
}
const env = () => ({
  ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, TMPDIR: join(dir, 'tmp'), BACKUP_ENV: join(dir, 'none'),
  AGE_RECIPIENT: 'age1test', BACKUP_REMOTE: 'off:mallow',
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mallow-backup-'))
  mkdirSync(join(dir, 'bin'))
  mkdirSync(join(dir, 'tmp'))
  fake('docker', 'echo "-- dump"')
  fake('age', 'cat > "$4"')
  fake('rclone', '')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('dumps the accounts tables only, encrypted, sends them off the server and keeps 30 days', () => {
  execFileSync('bash', [script], { env: env() })

  const calls = readFileSync(join(dir, 'calls'), 'utf8')
  expect(calls).toContain('docker exec mallow-db-prod sh -c pg_dump')
  expect(calls).toContain('--data-only "$@" pg_dump --table=public.accounts_* --exclude-table=public.accounts_deletions\n')
  expect(calls).toContain('pg_dump --table=public.accounts_deletions --column-inserts --on-conflict-do-nothing\n')
  expect(calls).toContain('age -r age1test -o')
  expect(calls).toMatch(/rclone copyto \S+prod\.age off:mallow\/prod\/accounts-\d{4}-\d\d-\d\d\.sql\.age/)
  expect(calls).toMatch(/rclone copyto \S+prod\.deletions\.age off:mallow\/prod\/deletions\.sql\.age/)
  expect(calls.match(/^age /gm)).toHaveLength(2) // nothing is sent unencrypted
  expect(calls).toContain('rclone delete --min-age 30d --include accounts-*')
  expect(existsSync(join(dir, 'tmp')) && readdirSync(join(dir, 'tmp'))).toEqual([])
})

it('sends nothing when the dump fails', () => {
  fake('docker', 'exit 1')
  expect(spawnSync('bash', [script], { env: env() }).status).not.toBe(0)
  expect(readFileSync(join(dir, 'calls'), 'utf8')).not.toContain('rclone')
  expect(readdirSync(join(dir, 'tmp'))).toEqual([])
})
