import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  OFFICIAL_MARKETPLACE_GIT_SOURCE,
  pluginMarketplaceListingSchema
} from '../../../shared/plugins/catalog/plugin-marketplace'
import { PluginMarketplaceService } from './plugin-marketplace-service'
import { marketplaceSourceId } from './plugin-marketplace-store'

it('shares the first official catalog read with concurrent views and refreshes, then retries independently', async () => {
  const pluginsDataDir = await mkdtemp(join(tmpdir(), 'orca-catalog-seed-'))
  const official = marketplaceSourceId(OFFICIAL_MARKETPLACE_GIT_SOURCE)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let revision = 0
  const service = new PluginMarketplaceService({
    pluginsDataDir,
    fetcher: async ({ id }) => {
      const version = id === official ? ++revision : 1
      if (id === official) {
        started.resolve()
        await release.promise
        if (version === 2) {
          throw new Error('offline')
        }
      }
      return {
        marketplaceCommit: String(version).repeat(40),
        marketplace: pluginMarketplaceListingSchema.parse({
          name: 'Catalog',
          owner: 'stablyai',
          plugins: []
        })
      }
    }
  })
  try {
    expect(await service.listCachedSnapshots()).toEqual([])
    expect(await service.listSources()).toEqual([])
    const first = service.seedDefaultSources()
    await started.promise
    const other = service.seedDefaultSources()
    const refresh = service.refreshSource(official)
    release.resolve()
    await Promise.all([first, other])
    expect((await refresh).marketplace?.resolvedCommit).toBe('1'.repeat(40))
    const community = (await service.listSources()).find((state) => !state.official)!
    await service.removeSource(community.id)
    await service.seedDefaultSources()
    expect((await service.listSources()).map(({ id }) => id)).toEqual([official])
    expect(await service.refreshSource(official)).toMatchObject({
      stale: true,
      marketplace: { resolvedCommit: '1'.repeat(40) }
    })
    expect((await service.refreshSource(official)).marketplace?.resolvedCommit).toBe('3'.repeat(40))
  } finally {
    release.resolve()
    await rm(pluginsDataDir, { recursive: true, force: true })
  }
})
