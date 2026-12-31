import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'

describe.skipIf(process.platform === 'win32').each(['darwin', 'linux'])(
  '%s packaged CLI',
  (platform) => {
    function fixture() {
      const home = realpathSync(mkdtempSync(join(tmpdir(), 'orca-cli-')))
      onTestFinished(() => rmSync(home, { recursive: true, force: true }))
      const mac = platform === 'darwin'
      const app = join(home, 'Orca.app', 'Contents')
      const resources = join(app, mac ? 'Resources' : 'resources')
      const name = mac ? 'orca' : 'orca-ide'
      const launcher = join(resources, 'bin', name)
      const electron = join(app, mac ? 'MacOS/Orca' : 'orca-ide')
      const metadata = join(resources, 'app.asar.unpacked/out/package.json')
      for (const file of [launcher, electron, metadata]) {
        mkdirSync(dirname(file), { recursive: true })
      }
      copyFileSync(`resources/${platform}/bin/${name}`, launcher)
      writeFileSync(electron, '#!/bin/sh\necho electron\n', { mode: 0o755 })
      writeFileSync(metadata, '{"version":"1.2.3"}\n')
      const custom = join(home, 'custom profile')
      const config = join(home, mac ? 'Library/Application Support' : '.config')
      const run = (args = ['status']) =>
        spawnSync('bash', ['-x', launcher, ...args], {
          env: {
            HOME: home,
            PATH: process.env.PATH,
            ORCA_USER_DATA_PATH: custom,
            ORCA_BACKGROUND_LAUNCH: '1'
          },
          encoding: 'utf8'
        })
      return { resources, metadata, custom, config, run }
    }

    // #69472 made ordinary CLI calls read package metadata even without a Bun installation.
    it('skips version and marker probes without a Bun runtime directory', () => {
      const { metadata, run } = fixture()
      const { stdout, stderr, status } = run()
      expect(status).toBe(0)
      expect(stdout.trim()).toBe('electron')
      expect(stderr).not.toContain(metadata)
      expect(stderr).not.toContain('.cli-enabled')
    })

    function install(profile, output) {
      const runtime = join(profile, 'runtime/bun-aot/1.2.3')
      mkdirSync(runtime, { recursive: true })
      writeFileSync(join(runtime, '.cli-enabled'), '1\n')
      writeFileSync(join(runtime, 'orca-runtime'), `#!/bin/sh\necho "${output}"\n`, { mode: 0o755 })
      writeFileSync(join(runtime, 'orca-runtime.libsqlite3.dylib'), '')
    }

    it('ignores downloaded Bun AOT binaries and CLI markers', () => {
      const { custom, run } = fixture()
      install(custom, 'bun-aot')
      const { stdout, stderr, status } = run()
      expect(status).toBe(0)
      expect(stdout.trim()).toBe('electron')
      expect(stderr).not.toContain('bun-aot')
    })

    it('routes fork-only bot commands to Electron when Bun AOT files and markers exist', () => {
      const home = realpathSync(mkdtempSync(join(tmpdir(), 'orca-cli-')))
      onTestFinished(() => rmSync(home, { recursive: true, force: true }))
      const contents = join(home, 'Orca.app', 'Contents')
      const launcher = join(contents, 'Resources', 'bin', 'orca')
      const electron = join(contents, 'MacOS', 'Orca')
      mkdirSync(dirname(launcher), { recursive: true })
      mkdirSync(dirname(electron), { recursive: true })
      copyFileSync(
        `resources/${platform}/bin/${platform === 'darwin' ? 'orca' : 'orca-ide'}`,
        launcher
      )
      writeFileSync(electron, '#!/bin/sh\necho "electron:$*"\n', { mode: 0o755 })
      const custom = join(home, 'custom profile')
      install(custom, 'bun-aot')
      const run = (args) =>
        spawnSync('bash', ['-x', launcher, ...args], {
          env: {
            HOME: home,
            PATH: process.env.PATH,
            ORCA_USER_DATA_PATH: custom,
            ORCA_BACKGROUND_LAUNCH: '1'
          },
          encoding: 'utf8'
        })

      for (const args of [
        ['bot', 'local-token', 'issue', '--bot', 'Scout', '--json'],
        ['bot', 'item', 'add', '--title', 'From a voice session', '--json']
      ]) {
        const { stdout, stderr, status } = run(args)
        expect(status).toBe(0)
        expect(stdout).toContain(`electron:`)
        expect(stdout).toContain(args.join(' '))
        expect(stdout).not.toContain('bun-aot')
        expect(stderr).not.toContain('bun-aot')
      }
    })

    it('ignores a bundled runtime even when .cli-enabled is present', () => {
      const { resources, custom, run } = fixture()
      const bundled = join(resources, 'runtime/bun-aot/orca-runtime')
      mkdirSync(dirname(bundled), { recursive: true })
      writeFileSync(bundled, '#!/bin/sh\necho "bundled"\n', { mode: 0o755 })
      writeFileSync(`${bundled}.libsqlite3.dylib`, '')
      expect(run().stdout.trim()).toBe('electron')
      const markerDir = join(custom, 'runtime/bun-aot/1.2.3')
      mkdirSync(markerDir, { recursive: true })
      writeFileSync(join(markerDir, '.cli-enabled'), '1\n')
      writeFileSync(join(markerDir, 'orca-runtime'), '#!/bin/sh\necho "downloaded"\n', {
        mode: 0o755
      })
      expect(run().stdout.trim()).toBe('electron')
    })
  }
)
