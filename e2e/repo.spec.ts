import { test, expect } from '@playwright/test'
import { execFileSync, execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '..')
const run = (cmd: string, cwd = root) =>
  execSync(cmd, { cwd, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CI: '1' } })

test.describe('repository acceptance criteria', () => {
  test.setTimeout(240_000)

  test('AC1: npm run build succeeds and produces api/bin/api and web/dist', () => {
    run('npm run build')
    expect(fs.existsSync(path.join(root, 'api/bin/api'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'web/dist/index.html'))).toBe(true)
  })

  test('AC2: go test and vitest pass', () => {
    run('go test ./...', path.join(root, 'api'))
    run('npm test --workspace web')
  })

  test('AC5: go vet reports nothing', () => {
    const out = execFileSync('go', ['vet', './...'], { cwd: path.join(root, 'api'), encoding: 'utf8', stdio: 'pipe' })
    expect(out).toBe('')
  })

  test('AC6: layout and script names', () => {
    for (const d of ['api', 'web', 'e2e']) expect(fs.statSync(path.join(root, d)).isDirectory()).toBe(true)
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    for (const s of ['build', 'test', 'e2e', 'dev']) expect(pkg.scripts[s]).toBeTruthy()
    expect(pkg.workspaces).toContain('web')
  })

  test('AC7: .gitignore and README content', () => {
    const gi = fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
    for (const e of ['node_modules', 'dist', 'api/bin', 'playwright-report', 'test-results']) expect(gi).toContain(e)
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
    for (const w of ['npm install', 'npm run dev', 'npm test', 'npm run e2e', 'Go 1.']) expect(readme).toContain(w)
  })
})
