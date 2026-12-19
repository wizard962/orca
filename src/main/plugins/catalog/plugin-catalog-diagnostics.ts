import { channel } from 'node:diagnostics_channel'
import { runWithGitCause } from '../../observability/git-operation-cause'

const catalogFetch = channel('orca.plugins.catalog.fetch')
let nextRequestId = 0

export function withCatalogFetch<T>(
  sourceId: string,
  operation: 'index' | 'images',
  run: () => Promise<T>
): Promise<T> {
  return catalogFetch.runStores({ requestId: ++nextRequestId, sourceId, operation }, () =>
    runWithGitCause(
      { family: 'plugin-catalog', reason: 'plugin-catalog-fetch', cache: 'uncached' },
      undefined,
      run
    )
  )
}
