import { defineCheck } from 'orca/testing'
export default defineCheck({
  empty: {},
  indexed: {
    requests: {
      'wiki.view': {
        ids: ['guides'],
        id: 'guides',
        busy: false,
        auto: true,
        error: '',
        status: { indexed: 1, pending: 2, failed: 1, orphans: 0, damaged: 0 },
        total: 1,
        tags: [{ tag: '开发', count: 1 }],
        pages: [{ id: 'a', title: '本地开发', summary: '如何启动开发环境', tags: ['开发'] }]
      }
    }
  }
})
