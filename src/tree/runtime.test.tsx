import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import TreeRenderer from './TreeRenderer'
import {
  createFetchRequest,
  createPageRuntime,
  resolveDeep,
  resolveExpression,
} from './runtime'
import { createMaterialRegistry } from './material'
import type { PageSchema } from './contract'
import { HOST_MATERIALS } from '../designer/materials'

const baseCtx = () => ({
  params: {
    formData: { name: '张三', age: 18 },
    name: '张三',
    age: 18,
  },
  globals: { enabled: true, user: { name: '李四' } },
  nodeState: { send: { res: { id: 7 } } },
  flowParams: { total: 3 },
})

describe('表达式求值', () => {
  it('支持 params / global / state / props 路径与模板替换', () => {
    const ctx = baseCtx()
    expect(resolveExpression('${name}', ctx)).toBe('张三')
    expect(resolveExpression('${formData.name}', ctx)).toBe('张三')
    expect(resolveExpression('${global.user.name}', ctx)).toBe('李四')
    expect(resolveExpression("${state('send').res.id}", ctx)).toBe(7)
    expect(resolveExpression('${age >= 18 && global.enabled}', ctx)).toBe(true)
    expect(resolveExpression('你好 ${name}，共 ${flow.total} 条', ctx)).toBe('你好 张三，共 3 条')
    expect(resolveExpression('${props.title}', ctx, { title: '标题' })).toBe('标题')
  })

  it('递归解析对象与数组里的字符串', () => {
    const resolved = resolveDeep(
      { name: '${formData.name}', list: ['${age}', 2], nested: { ok: '${global.enabled}' } },
      baseCtx(),
    ) as Record<string, unknown>
    expect(resolved).toEqual({ name: '张三', list: [18, 2], nested: { ok: true } })
  })
})

describe('PageRuntime 逻辑流执行', () => {
  function flowSchema(): PageSchema {
    return {
      elements: {
        root: { type: 'container', props: {} },
        nameInput: { type: 'input', props: { label: '姓名', name: 'name' } },
        result: { type: 'text', props: { text: '待提交' } },
        submitBtn: { type: 'button', props: { text: '提交' } },
      },
      layout: {
        root: 'root',
        structure: { root: { children: ['nameInput', 'result', 'submitBtn'] } },
      },
      logic: {
        flowBinds: { 'submitBtn.onClick': ['submitFlow'] },
        flows: {
          submitFlow: {
            headAddress: 'n1',
            flowNodeMap: {
              n1: {
                execute: { type: 'logic', logicType: 'start', props: {} },
                next: [{ address: 'n2' }],
              },
              n2: {
                execute: {
                  type: 'logic',
                  logicType: 'interfaceRequest',
                  props: {
                    url: '/api/demo/submit',
                    method: 'POST',
                    body: { name: '${formData.name}' },
                    saveTo: 'saved',
                  },
                },
                next: [{ address: 'n3' }],
              },
              n3: {
                execute: {
                  type: 'logic',
                  logicType: 'setMaterialProperty',
                  props: {
                    target: 'result',
                    prop: 'text',
                    value: '已提交：${global.saved.id}',
                  },
                },
                next: [{ address: 'n4' }],
              },
              n4: {
                execute: {
                  type: 'logic',
                  logicType: 'message',
                  props: { type: 'success', content: '操作成功' },
                },
                next: [],
              },
            },
          },
        },
      },
    }
  }

  it('事件触发接口请求、写入全局变量并回写组件属性', async () => {
    const schema = flowSchema()
    const request = vi.fn().mockResolvedValue({ id: 42, ok: true })
    const message = vi.fn()
    const runtime = createPageRuntime(schema, { request, message, appCode: 'demo' })

    runtime.setField('name', '王五')
    const res = await runtime.executeEvent('submitBtn', 'onClick', { extra: 1 })

    expect(res.handled).toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]![0]).toMatchObject({
      url: '/api/demo/submit',
      method: 'POST',
      body: { name: '王五' },
    })
    expect(message).toHaveBeenCalledWith('success', '操作成功')
    expect(runtime.resolveProps('result').text).toBe('已提交：42')
  })

  it('兼容 nodeId::event 与 nodeId::event-onEvent 绑定写法', async () => {
    const schema: PageSchema = {
      elements: { btn: { type: 'button' } },
      layout: { root: 'btn', structure: {} },
      logic: {
        flowBinds: { 'btn::onClick-onEvent': ['f1'] },
        flows: {
          f1: {
            headAddress: 'n1',
            flowNodeMap: {
              n1: {
                execute: { logicType: 'setVariables', props: { variable: 'clicked', value: 'yes' } },
                next: [],
              },
            },
          },
        },
      },
    }
    const runtime = createPageRuntime(schema)
    expect((await runtime.executeEvent('btn', 'onClick')).handled).toBe(true)
    expect(runtime.getVariable('clicked')).toBe('yes')
  })

  it('条件分支按表达式选路', async () => {
    const schema: PageSchema = {
      elements: { btn: { type: 'button' } },
      layout: { root: 'btn', structure: {} },
      logic: {
        flowBinds: { 'btn.onClick': ['f1'] },
        flows: {
          f1: {
            headAddress: 'c1',
            flowNodeMap: {
              c1: {
                execute: { logicType: 'condition', props: { expression: '${age > 10}' } },
                next: [
                  { address: 't1', conditionType: 'expression', condition: 'trueLine' },
                  { address: 'f1', conditionType: 'expression', condition: 'falseLine' },
                ],
              },
              t1: {
                execute: { logicType: 'setGlobal', props: { variables: { branch: 'big' } } },
                next: [],
              },
              f1: {
                execute: { logicType: 'setGlobal', props: { variables: { branch: 'small' } } },
                next: [],
              },
            },
          },
        },
      },
    }
    const runtime = createPageRuntime(schema)
    runtime.setField('age', 20)
    await runtime.executeEvent('btn', 'onClick')
    expect(runtime.getVariable('branch')).toBe('big')
  })
})

describe('请求器', () => {
  it('解包 Result 信封并透传 body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ success: true, data: { id: 1 } }),
    })
    const handler = createFetchRequest(fetchImpl as unknown as typeof fetch)
    const data = await handler({
      url: '/api/x',
      method: 'POST',
      headers: {},
      body: { a: 1 },
    })
    expect(data).toEqual({ id: 1 })
    const init = fetchImpl.mock.calls[0]![1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ a: 1 }))
  })

  it('success=false 时抛出业务错误', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ success: false, message: '参数错误' }),
    })
    const handler = createFetchRequest(fetchImpl as unknown as typeof fetch)
    await expect(handler({ url: '/api/x', method: 'POST', headers: {}, body: {} })).rejects.toThrow('参数错误')
  })

  it('注入动态请求头并在发起请求时取最新值', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ success: true, data: null }),
    })
    let token = 'first'
    const handler = createFetchRequest(fetchImpl as unknown as typeof fetch, {
      headers: () => ({
        Authorization: `Bearer ${token}`,
        'X-User-Id': 7,
        'X-Empty': undefined,
      }),
    })

    await handler({ url: '/api/x', method: 'POST', headers: { 'X-Trace': 't1' }, body: {} })
    token = 'second'
    await handler({ url: '/api/x', method: 'GET', headers: {} })

    const first = fetchImpl.mock.calls[0]![1] as RequestInit
    const second = fetchImpl.mock.calls[1]![1] as RequestInit
    expect(first.headers).toMatchObject({
      Accept: 'application/json',
      Authorization: 'Bearer first',
      'X-User-Id': '7',
      'X-Trace': 't1',
    })
    expect(first.headers).not.toHaveProperty('X-Empty')
    expect(second.headers).toMatchObject({ Authorization: 'Bearer second' })
  })
})

describe('TreeRenderer 运行态表单绑定', () => {
  it('输入写入 formData，文本表达式随运行态刷新', async () => {
    const schema: PageSchema = {
      elements: {
        root: { type: 'formContainer', props: { title: '表单' } },
        name: { type: 'input', props: { label: '姓名', name: 'name', placeholder: '请输入姓名' } },
        echo: { type: 'text', props: { text: '你好 ${formData.name}' } },
      },
      layout: {
        root: 'root',
        structure: { root: { children: ['name', 'echo'] } },
      },
    }
    const runtime = createPageRuntime(schema)
    const reg = createMaterialRegistry(HOST_MATERIALS)
    const { container } = render(<TreeRenderer schema={schema} materials={reg} runtime={runtime} />)
    await waitFor(() => expect(container.querySelector('input')).toBeTruthy())
    const input = container.querySelector('input') as HTMLInputElement
    fireEvent.change(input, { target: { value: '赵六' } })
    await waitFor(() => expect(runtime.getField('name')).toBe('赵六'))
    await waitFor(() => expect(screen.getByText('你好 赵六')).toBeTruthy())
  })
})
