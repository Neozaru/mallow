/** deploy/accounts/backup.sh with fake docker, age and rclone: what it runs, and that nothing is left behind. */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const script = resolve('deploy/accounts/backup.sh')

it('encrypts a consistent copy, sends it off the server and keeps 30 days', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mallow-backup-'))
  const data = join(dir, 'data')
  const bin = join(dir, 'bin')
  mkdirSync(join(data, 'prod'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(data, 'prod', 'deletions.log'), '2026-12-29T00:00:00.000Z abc\n')
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $1 $2 $3 $4 $5" >> "${dir}/calls"\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  fake('docker', `touch "${data}/prod/backup.sqlite"`)
  fake('age', 'touch "$4"')
  fake('rclone', '')

  execFileSync('bash', [script], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DATA: data, BACKUP_ENV: join(dir, 'none'), AGE_RECIPIENT: 'age1test', BACKUP_REMOTE: 'off:mallow' },
  })

  const calls = readFileSync(join(dir, 'calls'), 'utf8')
  expect(calls).toContain('docker exec mallow-prod node -e')
  expect(calls).toContain('age -r age1test -o')
  expect(calls).toMatch(/rclone copyto \S+prod\.age off:mallow\/prod\/accounts-\d{4}-\d\d-\d\d\.sqlite\.age/)
  expect(calls).toContain(`rclone copyto ${data}/prod/deletions.log off:mallow/prod/deletions.log`)
  expect(calls).toContain('rclone delete --min-age 30d --include accounts-*')
  expect(existsSync(join(data, 'prod', 'backup.sqlite'))).toBe(false)
  rmSync(dir, { recursive: true, force: true })
})
