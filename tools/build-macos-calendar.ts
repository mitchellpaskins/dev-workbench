import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

if (process.platform === 'darwin') {
  const base = resolve('out/macos-calendar')
  const bundle = join(base, 'Workbench Calendar.app')
  const executable = join(bundle, 'Contents/MacOS/WorkbenchCalendar')
  const source = resolve('native/macos/calendar.swift')
  const info = resolve('native/macos/calendar-info.plist')
  const updated = Math.max(statSync(source).mtimeMs, statSync(info).mtimeMs, statSync(import.meta.filename).mtimeMs)
  if ((statSync(executable, { throwIfNoEntry: false })?.mtimeMs ?? 0) < updated) {
    if (spawnSync('/usr/bin/xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }).status !== 0) {
      console.warn('Install the Xcode Command Line Tools to build the Apple Calendar helper.')
    } else {
      mkdirSync(join(bundle, 'Contents/MacOS'), { recursive: true })
      copyFileSync(info, join(bundle, 'Contents/Info.plist'))
      const compile = spawnSync('/usr/bin/xcrun', ['swiftc', '-parse-as-library', '-O',
        '-module-cache-path', join(base, 'module-cache'),
        '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', info,
        source, '-o', executable], { stdio: 'inherit' })
      if (compile.status !== 0) process.exit(compile.status ?? 1)
      const signed = spawnSync('/usr/bin/codesign', ['--force', '--sign', '-', bundle], { stdio: 'inherit' })
      if (signed.status !== 0) process.exit(signed.status ?? 1)
    }
  }
}
