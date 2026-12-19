import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { hexToRgb } from '../../../../src/shared/color/rgba-contrast'
import { parsePluginAppThemeArtifact } from '../../../../src/shared/plugins/artifacts/plugin-theme-artifact'
import { parsePluginManifest } from '../../../../src/shared/plugins/manifest/plugin-manifest'
import { safePluginThemeTokens } from '../../../../src/renderer/src/app-shell/appearance/plugin-theme-tokens'

const root = new URL('../../../../plugins/vetta-themes/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('orca-plugin.json', root), 'utf8'))
const palettes = {
  'vetta-mono-light': '#000000',
  'vetta-mono-dark': '#e4e4e4',
  'vetta-classic-light': '#4f46e5',
  'vetta-classic-dark': '#6366f1',
  'vetta-paper-light': '#9c2b23',
  'vetta-rose-pine-light': '#286983',
  'vetta-rose-pine-dark': '#c4a7e7',
  'vetta-sakura-light': '#b83a67',
  'vetta-sakura-dark': '#f29db5'
}

test('Vetta registers the nine workbench theme IDs as data', () => {
  expect(parsePluginManifest(manifest).ok).toBe(true)
  expect(manifest.execution).toBe('data')
  expect(manifest.contributes.themes.map(({ id }) => id).sort()).toEqual(
    Object.keys(palettes).sort()
  )
})

test.each(manifest.contributes.themes)(
  '$id survives strict loading and contrast filtering',
  ({ id, path }) => {
    const raw = readFileSync(new URL(path, root))
    expect(raw.byteLength).toBeLessThan(16 * 1024)
    const { base, tokens } = parsePluginAppThemeArtifact(raw.toString('utf8'), 'strict')
    expect(base).toBe(id.split('-').at(-1))
    expect(tokens['--primary']).toBe(palettes[id])
    const builtIns = { '--git-decoration-added': base === 'light' ? '#587c0c' : '#81b88b' }
    const probe = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? hexToRgb(value) : null)
    expect(safePluginThemeTokens(tokens, base, builtIns, probe)).toEqual(tokens)
  }
)
