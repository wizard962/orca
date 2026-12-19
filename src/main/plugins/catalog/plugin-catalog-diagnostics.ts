import { channel } from 'node:diagnostics_channel'

const catalogFetch = channel('orca.plugins.catalog.fetch')
let nextRequestId = 0

// Bind an AsyncLocalStorage to this channel at the spawn probe to attribute nested Git commands.
export function withCatalogFetch<T>(
  sourceId: string,
  operation: 'index' | 'images',
  run: () => Promise<T>
): Promise<T> {
  return catalogFetch.runStores({ requestId: ++nextRequestId, sourceId, operation }, run)
}
