import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { projectPatrolCurrent } from './patrol-model'

const cards = ['a', 'b'].map(id => ({
  id: `example-task-${id}`,
  title: `【待上线】service｜旧技术标题 ${id}`,
  status: 'blocked',
  latest_summary: 'raw_protocol_failure hidden-run-id',
  body: `**PR：** [当前提案 CLOSED未合并](https://github.com/example/service/pull/31)\n项目：service\n看板问题：请求异常需要补评审 ${id}\n当前结论：工具续接失败，评审补充尚未完成 ${id}\n下一步：恢复原会话后补评审答复与回归\n负责方：巡检执行器维护方\n需要你：当前不要合并\n<details><summary>旧记录</summary>历史技术内容 raw_protocol_failure hidden-run-id ${'旧日志'.repeat(15000)} [旧PR](https://github.com/example/service/pull/4)</details>`
}))

it('keeps a helper label explicit and shows only its current primary PR', () => {
  const current = projectPatrolCurrent({
    id: 'helper',
    title: 'old build process',
    status: 'ready',
    body: '当前事项：补齐打包证据\n当前结论：仍缺当前版本打包结果\n下一步：构建器提供结果\n负责方：原构建器\n需要你：等待构建结果\nPR：[修复 OPEN](https://github.com/example/service/pull/31) · [诊断 Draft](https://github.com/example/service/pull/32)'
  })

  expect(current.title.text).toBe('补齐打包证据')
  expect(current.refs.map(ref => ref.number)).toEqual(['31'])
})

const details = Object.fromEntries(
  cards.map(card => [
    card.id,
    {
      task: card,
      comments: [{ id: 'previous-comment', body: '保留的原始留言', author: 'example', created_at: 1 }],
      events: [],
      attachments: [],
      links: { parents: [], children: [] },
      runs: []
    }
  ])
)

function dashboard(fetchJSON: ReturnType<typeof vi.fn>, profile = 'default') {
  let Page: React.ComponentType = () => null

  const element =
    (tag: string) =>
    ({ children, onValueChange: _change, size: _size, variant: _variant, ...props }: any) =>
      React.createElement(tag, props, children)

  Object.assign(window, {
    __HERMES_PLUGIN_SDK__: {
      React,
      hooks: React,
      components: {
        Button: element('button'),
        Input: element('input'),
        Select: element('select'),
        SelectOption: element('option'),
        Card: element('div'),
        CardContent: element('div'),
        Badge: element('span'),
        Label: element('label')
      },
      utils: { cn: (...args: string[]) => args.join(' '), timeAgo: () => '' },
      fetchJSON,
      buildWsUrl: () => new Promise(() => {})
    },
    __HERMES_PLUGINS__: {
      register: (_name: string, component: React.ComponentType) => {
        Page = component
      }
    }
  })
  const script = window.document.createElement('script')
  script.setAttribute('data-hermes-profile', profile)
  const currentScript = vi.spyOn(window.document, 'currentScript', 'get').mockReturnValue(script)

  try {
    // The real served IIFE registers the original route; no private component export or source rewrite.
    new Function(readFileSync(resolve(process.cwd(), '../../plugins/kanban/dashboard/dist/index.js'), 'utf8'))()
  } finally {
    currentScript.mockRestore()
  }

  return Page
}

function source() {
  return vi.fn(async (url: string, options?: { method?: string; body?: string }) => {
    if (url.includes('/boards')) {
      return {
        current: 'patrol',
        boards: [
          { slug: 'patrol', total: 2 },
          { slug: 'other', total: 2 }
        ]
      }
    }

    if (url.includes('/board?')) {
      return { columns: [{ name: 'blocked', tasks: cards }], tenants: [], assignees: [] }
    }

    if (url.includes('/home-channels')) {
      return {
        home_channels: [{ platform: 'example', name: 'Example room', chat_id: 'example-room', subscribed: false }]
      }
    }

    const id = url.match(/\/tasks\/([^/?]+)/)?.[1]

    if (id && url.includes('/comments') && options?.method === 'POST') {
      const body = JSON.parse(options.body!).body
      details[id] = {
        ...details[id],
        comments: [...details[id].comments, { id: 'new-comment', body, author: 'example', created_at: 2 }]
      }

      return {}
    }

    if (id && url.includes('/log')) {
      return { log: '技术日志', running: false }
    }

    if (id) {
      return details[id]
    }

    return {}
  })
}

async function openCard(id: 'a' | 'b') {
  fireEvent.click(await screen.findByRole('button', { name: `请求异常需要补评审 ${id}` }))

  return screen.findByRole('region', { name: '当前概况' })
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

it('screenshot-matched Dashboard drawer defaults to authored current facts and conditionally mounts the unchanged history', async () => {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const fetchJSON = source()
  const Page = dashboard(fetchJSON)
  const view = render(<Page />)
  const current = await openCard('a')
  expect(within(current).getByRole('heading', { level: 2 }).textContent).toBe('请求异常需要补评审 a')
  expect(within(current).getByText('受阻')).toBeTruthy()

  for (const text of [
    '卡在哪里',
    '下一步',
    '负责方',
    '需要你',
    '工具续接失败，评审补充尚未完成 a',
    '恢复原会话后补评审答复与回归',
    '巡检执行器维护方',
    '当前不要合并'
  ]) {
    expect(within(current).getByText(text)).toBeTruthy()
  }

  expect(
    within(current)
      .getByRole('link', { name: /example\/service #31 · 已关闭/ })
      .getAttribute('href')
  ).toBe('https://github.com/example/service/pull/31')
  expect(view.container.textContent).not.toMatch(
    /Notify home channels|Description|Comments reach the worker|历史技术内容|raw_protocol|hidden-run-id|example-task-a|保留的原始留言/
  )
  expect(fetchJSON.mock.calls.some(([url]) => /\/log|home-channels/.test(url))).toBe(false)
  expect(screen.queryByRole('button', { name: 'Unblock' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '历史与技术记录' }))
  await screen.findByText('Notify home channels')
  expect(screen.getByText('Description')).toBeTruthy()
  expect(screen.getByText('保留的原始留言')).toBeTruthy()
  expect(
    screen.getByText(/Comments reach the worker on its next run or kanban_show\(\) — no need to block the task first\./)
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Unblock' })).toBeTruthy()
  expect(fetchJSON.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '返回当前概况' }))
  expect(screen.queryByText('Description')).toBeNull()
  expect(screen.queryByText('保留的原始留言')).toBeNull()
  expect(view.container.textContent).not.toContain('历史技术内容')
  expect(screen.getByRole('region', { name: '当前概况' })).toBeTruthy()
})

it('留言 uses the original comment endpoint and preserves the same source record and comments', async () => {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const fetchJSON = source()
  const Page = dashboard(fetchJSON)
  render(<Page />)
  await openCard('a')
  fireEvent.click(screen.getByRole('button', { name: '留言' }))
  fireEvent.change(screen.getByRole('textbox', { name: '留言内容' }), { target: { value: '请补充当前审核结论' } })
  fireEvent.click(screen.getByRole('button', { name: '发送留言' }))
  await waitFor(() =>
    expect(
      fetchJSON.mock.calls.some(
        ([url, options]) =>
          url === '/api/plugins/kanban/tasks/example-task-a/comments?board=patrol' &&
          options?.method === 'POST' &&
          options.body === JSON.stringify({ body: '请补充当前审核结论' })
      )
    ).toBe(true)
  )
  fireEvent.click(screen.getByRole('button', { name: '历史与技术记录' }))
  await screen.findByText('请补充当前审核结论')
  expect(screen.getByText('保留的原始留言')).toBeTruthy()
  expect(fetchJSON.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1)
})

it('task switching resets history and compose synchronously and rejects an out-of-order original-card response', async () => {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const base = source()
  let delay = false
  let finish!: (data: unknown) => void

  const fetchJSON = vi.fn((url: string, options?: any) =>
    delay && url === '/api/plugins/kanban/tasks/example-task-a?board=patrol'
      ? new Promise(resolve => {
          finish = resolve
        })
      : base(url, options)
  )

  const Page = dashboard(fetchJSON)
  render(<Page />)
  await openCard('a')
  fireEvent.click(screen.getByRole('button', { name: '留言' }))
  fireEvent.change(screen.getByRole('textbox', { name: '留言内容' }), { target: { value: '未发送草稿' } })
  await openCard('b')
  expect(screen.queryByRole('textbox', { name: '留言内容' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '留言' }))
  expect((screen.getByRole('textbox', { name: '留言内容' }) as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: '历史与技术记录' }))
  await screen.findByText('Description')
  delay = true
  fireEvent.click(screen.getByRole('button', { name: '请求异常需要补评审 a' }))
  expect(screen.queryByText('Description')).toBeNull()
  expect(screen.queryByRole('region', { name: '当前概况' })).toBeNull()
  expect(screen.getByText('正在加载当前概况…')).toBeTruthy()
  await openCard('b')
  await act(async () => {
    finish(details['example-task-a'])
    await Promise.resolve()
  })
  expect(within(screen.getByRole('region', { name: '当前概况' })).getByRole('heading', { level: 2 }).textContent).toBe(
    '请求异常需要补评审 b'
  )
  expect(screen.queryByRole('button', { name: '返回当前概况' })).toBeNull()
  expect(fetchJSON.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true)
})

it('profile remount discards pending reads, and other boards keep the screenshot-matched legacy drawer', async () => {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const base = source()
  let finish!: (data: unknown) => void

  const old = vi.fn((url: string, options?: any) =>
    url === '/api/plugins/kanban/tasks/example-task-a?board=patrol'
      ? new Promise(resolve => {
          finish = resolve
        })
      : base(url, options)
  )

  const OldPage = dashboard(old, 'old-profile')
  const view = render(<OldPage />)
  fireEvent.click(await screen.findByRole('button', { name: '请求异常需要补评审 a' }))
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  const NewPage = dashboard(base, 'new-profile')
  view.rerender(<NewPage />)
  await openCard('b')
  await act(async () => {
    finish(details['example-task-a'])
    await Promise.resolve()
  })
  expect(within(screen.getByRole('region', { name: '当前概况' })).getByRole('heading', { level: 2 }).textContent).toBe(
    '请求异常需要补评审 b'
  )
  cleanup()
  localStorage.setItem('hermes.kanban.selectedBoard', 'other')
  const OtherPage = dashboard(base, 'new-profile')
  render(<OtherPage />)
  fireEvent.click(await screen.findByText(cards[0].title))
  await screen.findByText('Notify home channels')
  expect(screen.getByText('Description')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '历史与技术记录' })).toBeNull()
  expect(screen.queryByRole('region', { name: '当前概况' })).toBeNull()
})

it('current projection uses only authored fields, escapes at the adapter boundary, and never crops a qualification', () => {
  const current = projectPatrolCurrent({
    id: 'example',
    title: '【待上线】旧标题',
    status: 'done',
    latest_summary: '不得拿来作为当前结论',
    body:
      '看板问题：<img src=x onerror=alert(1)>\n当前结论：尚未恢复，不要合并\n下一步：' +
      '待确认'.repeat(40) +
      '\n<details>负责方：历史负责人</details>'
  })

  expect(current.status).toBe('已完成')
  expect(current.title.full).toBe('<img src=x onerror=alert(1)>')
  expect(current.sections.find(section => section.label === '卡在哪里')?.full).toBe('尚未恢复，不要合并')
  const next = current.facts.find(fact => fact.label === '下一步')!
  expect(next.full).toBe('待确认'.repeat(40))
  expect(next.expand).toBe(true)
  expect(current.facts.some(fact => fact.label === '负责方' || fact.label === '需要你')).toBe(false)
})

it('actual Dashboard current-field markup renders as escaped text without an executable element', async () => {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const base = source()
  const literal = '<img src=x onerror=alert(1)>'

  const fetchJSON = vi.fn((url: string, options?: any) =>
    url === '/api/plugins/kanban/tasks/example-task-a?board=patrol'
      ? Promise.resolve({
          ...details['example-task-a'],
          task: {
            ...cards[0],
            body: cards[0].body.replace('当前结论：工具续接失败，评审补充尚未完成 a', `当前结论：${literal}`)
          }
        })
      : base(url, options)
  )

  const Page = dashboard(fetchJSON)
  render(<Page />)
  const current = await openCard('a')
  expect(within(current).getByText(literal)).toBeTruthy()
  expect(current.querySelector('img')).toBeNull()
  expect(current.querySelector('script')).toBeNull()
})

async function currentFrom(override: Partial<(typeof cards)[number]>) {
  localStorage.setItem('hermes.kanban.selectedBoard', 'patrol')
  const base = source()

  const fetchJSON = vi.fn((url: string, options?: any) =>
    url === '/api/plugins/kanban/tasks/example-task-a?board=patrol'
      ? Promise.resolve({ ...details['example-task-a'], task: { ...cards[0], ...override } })
      : base(url, options)
  )

  const Page = dashboard(fetchJSON)
  const view = render(<Page />)
  const current = await openCard('a')

  return { current, fetchJSON, view }
}

describe('current section drawer contract', () => {
  it('shows current problem, solution, blocker and every authored human review point before history', async () => {
    const points = [
      '已回复：解释空值来源，尚待复审',
      '已修改：保留失败分支',
      '待决定：是否保留兼容路径',
      '待复审：验证覆盖边界',
      '已回复：没有合并许可',
      '待决定：尚未确认部署安排'
    ]

    const { current, fetchJSON } = await currentFrom({
      body:
        '看板问题：请求处理失败\n下一步：负责人逐项复审\n负责方：服务维护方\n需要你：不要合并或部署\n## 问题描述\n空输入触发异常，尚不能认定所有请求受影响。\n## 解决方案\n添加最小校验，不跳过原有失败分支。\n## 验证结果\n当前检查未完成，不具备合并条件。\n## 当前评审\n' +
        points.map(point => '- ' + point).join('\n') +
        '\n- [原始评审](https://github.com/example/service/pull/31#discussion_r42)\n<details>旧失败与已废弃评审，不应进入当前内容</details>'
    })

    for (const label of ['问题', '解决方案', '卡在哪里'])
      {expect(within(current).getByRole('region', { name: label })).toBeTruthy()}

    expect(within(current).getByText('空输入触发异常，尚不能认定所有请求受影响。')).toBeTruthy()
    expect(within(current).getByText('添加最小校验，不跳过原有失败分支。')).toBeTruthy()
    expect(within(current).getByText('当前检查未完成，不具备合并条件。')).toBeTruthy()

    for (const point of points) {expect(within(current).getByText(point)).toBeTruthy()}
    expect(within(current).getByRole('link', { name: '原始评审' }).getAttribute('href')).toBe(
      'https://github.com/example/service/pull/31#discussion_r42'
    )
    expect(current.textContent).not.toMatch(/旧失败|已废弃评审|全部已解决/)
    expect(fetchJSON.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true)
    expect(screen.queryByText('Description')).toBeNull()
  })

  it('prefers explicit current summaries and uses a literal title without guessing a diagnosis', async () => {
    const { current } = await currentFrom({
      title: '【待上线】service｜禁止跳过复核，尚未确认原因',
      body: '问题摘要：仅确认样本异常，根因未知\n解决方案摘要：尚未决定是否修改\n卡点：缺少同一样本证据\n## 问题描述\n较早的当前说明\n## 解决方案\n较早的当前方案\n## 验证结果\n较早的当前结果'
    })

    expect(within(current).getByRole('heading', { level: 2 }).textContent).toBe('禁止跳过复核，尚未确认原因')
    expect(within(current).getByText('仅确认样本异常，根因未知')).toBeTruthy()
    expect(within(current).getByText('尚未决定是否修改')).toBeTruthy()
    expect(within(current).getByText('缺少同一样本证据')).toBeTruthy()
    expect(current.textContent).not.toMatch(/待补充问题摘要|较早的当前/)
  })

  it('prefers the authored missing review over passed local verification while retaining current qualifications', async () => {
    const { current } = await currentFrom({
      body: '看板问题：尚待最终审核\n还差：负责人完成最终代码复审\n当前结论：尚未批准合并，生产包含情况未知\n下一步：确认生产版本包含修复\n## 验证结果\n本地测试已通过。'
    })

    const blocker = within(current).getByRole('region', { name: '卡在哪里' })
    expect(blocker.textContent).toContain('负责人完成最终代码复审')
    expect(blocker.textContent).not.toContain('本地测试已通过')
    expect(within(current).getByText('尚未批准合并，生产包含情况未知')).toBeTruthy()
    expect(within(current).getByText('确认生产版本包含修复')).toBeTruthy()
  })

  it('shows a long literal title in the initial heading without substituting a generic label', async () => {
    const title = '当前仅确认部分样本存在异常，仍需负责人复核影响范围与最终实现，尚未获得合并或部署许可'
    const { current } = await currentFrom({ title: '【待审核】service｜' + title, body: '' })

    expect(within(current).getByRole('heading', { level: 2 }).textContent).toBe(title)
    expect(within(current).queryByText('当前事项')).toBeNull()
    expect(screen.queryByText('Description')).toBeNull()
  })

  it('expands complete long current text inline without losing its trailing negation or qualification', async () => {
    const long = '已验证当前样本。'.repeat(25) + '但是尚未证明生产已恢复，不得合并或部署。'

    const { current } = await currentFrom({
      body:
        '看板问题：需要确认影响范围\n## 问题描述\n仅确认部分请求受影响。\n## 解决方案\n' +
        long +
        '\n## 验证结果\n等待负责人确认。<details>旧历史不得混入</details>'
    })

    const solution = within(current).getByRole('region', { name: '解决方案' })
    const disclosure = solution.querySelector('details')!
    expect(disclosure.open).toBe(true)
    expect(within(disclosure).getByText('完整内容')).toBeTruthy()
    expect(within(solution).getByText(long)).toBeTruthy()
    expect(solution.textContent).not.toContain('历史与技术记录')
    expect(screen.queryByText('Description')).toBeNull()
  })

  it('explains a stopped completed card and escapes current sections and review markup', async () => {
    const literal = '<img src=x onerror=alert(1)>'

    const { current } = await currentFrom({
      status: 'done',
      title: '【待上线】service｜停止重复验证',
      body:
        '## 问题描述\n' +
        literal +
        '\n## 解决方案\n停止重复验证，沿用另一项工作；不代表生产恢复。\n## 验证结果\n负责人要求停止，本卡已归并，修复尚未确认。\n## 当前评审\n- 待决定：[禁止脚本](javascript:alert(1))\n- <script>alert(1)</script>\n- [来源](https://example.com/review)'
    })

    expect(within(current).getByText('已完成')).toBeTruthy()
    expect(within(current).getByText('负责人要求停止，本卡已归并，修复尚未确认。')).toBeTruthy()
    expect(within(current).getByText(literal)).toBeTruthy()
    expect(within(current).getByText('待决定：[禁止脚本](javascript:alert(1))')).toBeTruthy()
    expect(current.querySelector('img, script')).toBeNull()
    expect([...current.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual([
      'https://example.com/review'
    ])
    expect(current.textContent).not.toMatch(/已修复|原任务已完成，具体结论待补充/)
  })

  it('names only the missing facts and preserves a nonempty literal task title', async () => {
    const { current } = await currentFrom({
      title: '【待验证】service｜等待原构建器提供证据',
      body: '',
      latest_summary: '未经确认的旧叙事，不能作为当前说明'
    })

    expect(within(current).getByRole('heading', { level: 2 }).textContent).toBe('等待原构建器提供证据')
    expect(within(current).getByText('未记录解决方案')).toBeTruthy()
    expect(within(current).getByText('未记录当前卡点')).toBeTruthy()
    expect(current.textContent).not.toMatch(/待补充问题摘要|具体结论待补充|下一步待补充|未经确认的旧叙事/)
  })
})
