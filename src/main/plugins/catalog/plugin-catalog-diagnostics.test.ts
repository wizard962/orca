import { expect, it } from 'vitest'
import { getGitOperationCause } from '../../observability/git-operation-cause'
import { setActiveSink } from '../../observability/tracer'
import { withCatalogFetch } from './plugin-catalog-diagnostics'

it('isolates catalog Git attribution from concurrent and detached work', async () => {
  setActiveSink({ push() {}, flush() {}, close() {} })
  try {
    const release = Promise.withResolvers<void>()
    const fetch = withCatalogFetch('source', 'index', async () => {
      await release.promise
      expect(getGitOperationCause()).toMatchObject({
        family: 'plugin-catalog',
        reason: 'plugin-catalog-fetch'
      })
      const detached = Promise.withResolvers<void>()
      return { detached, result: detached.promise.then(getGitOperationCause) }
    })
    expect(getGitOperationCause()).toBeUndefined()
    release.resolve()
    const { detached, result } = await fetch
    detached.resolve()
    expect(await result).toBeUndefined()
  } finally {
    setActiveSink(null)
  }
})
