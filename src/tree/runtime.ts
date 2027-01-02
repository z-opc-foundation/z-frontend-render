import type { FlowNode, LogicFlow, PageSchema } from './contract'
import type { MaterialRuntimeBinding } from './material'

/**
 * 页面运行态逻辑引擎：消费 PageSchema.logic，执行事件绑定的逻辑流。
 *
 * 与 z-lc-logic 的 Java 实现对齐（表达式 / 21 类节点 / 分支 / 子流程 / 8 类作用域），
 * 同时兼容设计器 LogicDrawer 产出的扁平字段（variable/value、name/value、stateKey 等）。
 */

export interface RuntimeRequest {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}

export type RuntimeRequestHandler = (req: RuntimeRequest) => Promise<unknown> | unknown

export type RuntimeHeaderValue = string | number | null | undefined
export type RuntimeHeaders = Record<string, RuntimeHeaderValue> | (() => Record<string, RuntimeHeaderValue>)

export interface FetchRequestOptions {
  headers?: RuntimeHeaders
}

export interface PageRuntimeOptions {
  appCode?: string
  request?: RuntimeRequestHandler
  fetchImpl?: typeof fetch
  headers?: RuntimeHeaders
  script?: (code: string, vars: Record<string, unknown>) => unknown
  message?: (type: string, content: string) => void
  navigate?: (url: string) => void
  openModal?: (id: string, props?: Record<string, unknown>) => void
  closeModal?: (id: string) => void
}

interface EvalContext {
  params: Record<string, unknown>
  globals: Record<string, unknown>
  nodeState: Record<string, Record<string, unknown>>
  flowParams: Record<string, unknown>
  props?: Record<string, unknown>
}

interface ExecContext extends EvalContext {
  propsVars: Record<string, unknown>
  stopped: boolean
  staged: Record<string, Record<string, unknown>>
}

interface ExecutableNode {
  kind: 'logic' | 'flow'
  address?: string
  logicType?: string
  props: Record<string, unknown>
  branches: Array<{ conditionType?: string; condition?: string; nodes: ExecutableNode[] }>
  flowNodes: ExecutableNode[]
}

const DEFAULT_HEADERS: Record<string, string> = { Accept: 'application/json' }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function truthy(v: unknown): boolean {
  if (v == null) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  const s = String(v)
  return s !== '' && s.toLowerCase() !== 'false'
}

function compareTo(l: unknown, r: unknown): number {
  if (l == null && r == null) return 0
  if (l == null) return -1
  if (r == null) return 1
  if (typeof l === 'number' && typeof r === 'number') return l - r
  if (l instanceof Date && r instanceof Date) return l.getTime() - r.getTime()
  return String(l).localeCompare(String(r))
}

function compare(l: unknown, r: unknown, op: string): boolean {
  const c = compareTo(l, r)
  switch (op) {
    case '==': return c === 0
    case '!=': return c !== 0
    case '>': return c > 0
    case '<': return c < 0
    case '>=': return c >= 0
    case '<=': return c <= 0
    default: return false
  }
}

function findTopLevel(s: string, op: string): number {
  let depth = 0
  let quote = ''
  for (let i = 0; i <= s.length - op.length; i++) {
    const c = s[i]!
    if (quote) {
      if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"') { quote = c; continue }
    if (c === '(') { depth++; continue }
    if (c === ')') { depth--; continue }
    if (depth === 0 && s.startsWith(op, i)) return i
  }
  return -1
}

function matchingClose(s: string, start: number): number {
  let depth = 0
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function splitPath(p: string): string[] {
  return p ? p.split('.') : []
}

function resolvePath(expr: string, ctx: EvalContext): unknown {
  let path = expr
  const m = /^state\(['"]([^'"]+)['"]\)\.(.*)$/.exec(path)
  if (m) path = `state.${m[1]}.${m[2]}`
  const segs = splitPath(path)
  if (segs.length === 0) return null
  const root = segs[0]!
  let cur: unknown
  let start = 1
  switch (root) {
    case 'global':
    case 'g':
      cur = ctx.globals
      break
    case 'flow':
      cur = ctx.flowParams
      break
    case 'props':
      cur = ctx.props ?? {}
      break
    case 'state':
      if (segs.length < 2) return null
      cur = ctx.nodeState[segs[1]!] ?? {}
      start = 2
      break
    case 'params':
    case 'p':
      cur = ctx.params
      break
    default:
      cur = Object.prototype.hasOwnProperty.call(ctx.params, root)
        ? ctx.params[root]
        : ctx.globals[root]
      break
  }
  for (let i = start; i < segs.length; i++) {
    if (!isRecord(cur)) return null
    cur = cur[segs[i]!]
    if (cur == null) return null
  }
  return cur
}

function atom(expr: string, ctx: EvalContext): unknown {
  if (!expr) return null
  if ((expr.startsWith("'") && expr.endsWith("'")) || (expr.startsWith('"') && expr.endsWith('"'))) {
    return expr.slice(1, -1)
  }
  if (/^true$/i.test(expr)) return true
  if (/^false$/i.test(expr)) return false
  if (/^null$/i.test(expr)) return null
  if (/^-?\d+$/.test(expr)) return Number.parseInt(expr, 10)
  if (/^-?\d+\.\d+$/.test(expr)) return Number.parseFloat(expr)
  return resolvePath(expr, ctx)
}

function evalExpr(expr: string, ctx: EvalContext): unknown {
  const or = findTopLevel(expr, '||')
  if (or >= 0) {
    if (truthy(evalExpr(expr.slice(0, or), ctx))) return true
    return truthy(evalExpr(expr.slice(or + 2), ctx))
  }
  const and = findTopLevel(expr, '&&')
  if (and >= 0) {
    if (!truthy(evalExpr(expr.slice(0, and), ctx))) return false
    return truthy(evalExpr(expr.slice(and + 2), ctx))
  }
  for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
    const idx = findTopLevel(expr, op)
    if (idx >= 0) {
      const l = evalExpr(expr.slice(0, idx), ctx)
      const r = evalExpr(expr.slice(idx + op.length), ctx)
      return compare(l, r, op)
    }
  }
  return atom(expr.trim(), ctx)
}

function resolveString(text: string, ctx: EvalContext): unknown {
  const trimmed = text.trim()
  if (trimmed.startsWith('${') && trimmed.endsWith('}') && matchingClose(trimmed, 1) === trimmed.length - 1) {
    return evalExpr(trimmed.slice(2, -1).trim(), ctx)
  }
  let out = ''
  let i = 0
  let replaced = false
  while (i < text.length) {
    const open = text.indexOf('${', i)
    if (open < 0) { out += text.slice(i); break }
    const close = matchingClose(text, open + 1)
    if (close < 0) { out += text.slice(i); break }
    out += text.slice(i, open)
    const v = evalExpr(text.slice(open + 2, close).trim(), ctx)
    out += v == null ? '' : String(v)
    i = close + 1
    replaced = true
  }
  return replaced ? out : text
}

/** 求值单个值：字符串里的 ${...} 会被解析，其它类型原样返回 */
export function resolveExpression(value: unknown, ctx: EvalContext, props?: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    return resolveString(value, { ...ctx, props: props ?? ctx.props })
  }
  return value
}

/** 递归求值对象/数组里的表达式（用于 props、请求体等） */
export function resolveDeep(value: unknown, ctx: EvalContext, props?: Record<string, unknown>): unknown {
  const full = props ? { ...ctx, props } : ctx
  if (typeof value === 'string') return resolveString(value, full)
  if (Array.isArray(value)) return value.map((v) => resolveDeep(v, ctx, props))
  if (isRecord(value)) {
    const out: Record<string, unknown> = {}
    Object.entries(value).forEach(([k, v]) => { out[k] = resolveDeep(v, ctx, props) })
    return out
  }
  return value
}

function normalizeHeaders(source?: RuntimeHeaders): Record<string, string> {
  if (!source) return {}
  const raw = typeof source === 'function' ? source() : source
  const out: Record<string, string> = {}
  Object.entries(raw ?? {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') out[k] = String(v)
  })
  return out
}

export function createFetchRequest(
  fetchImpl?: typeof fetch,
  options: FetchRequestOptions = {},
): RuntimeRequestHandler {
  return async (req) => {
    const impl = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
    if (!impl) throw new Error('当前环境没有 fetch，无法发起接口请求')
    const url = new URL(req.url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    let { body } = req
    const method = req.method.toUpperCase()
    if ((method === 'GET' || method === 'HEAD') && isRecord(body)) {
      Object.entries(body).forEach(([k, v]) => {
        if (v !== undefined && v !== null) url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      })
      body = undefined
    }
    const headers: Record<string, string> = {
      ...DEFAULT_HEADERS,
      ...normalizeHeaders(options.headers),
      ...req.headers,
    }
    let payload: string | undefined
    if (body !== undefined && body !== null) {
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json'
      }
      if (typeof body === 'string') {
        try { payload = JSON.stringify(JSON.parse(body)) } catch { payload = body }
      } else {
        payload = JSON.stringify(body)
      }
    }
    const res = await impl(url.toString(), {
      method,
      headers,
      credentials: 'same-origin',
      body: method === 'GET' || method === 'HEAD' ? undefined : payload,
    })
    if (res.status === 401 || res.status === 403) throw new Error('未登录或无权限')
    const text = await res.text()
    if (!res.ok) {
      let msg = `HTTP ${res.status}`
      try {
        const errBody = JSON.parse(text) as { message?: string; msg?: string }
        if (errBody.message || errBody.msg) msg = String(errBody.message ?? errBody.msg)
      } catch { /* ignore */ }
      throw new Error(msg)
    }
    if (!text || text.trim().startsWith('<')) {
      throw new Error('接口返回了 HTML 页面（通常是未登录被重定向到登录页）')
    }
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { return text }
    if (isRecord(parsed) && 'success' in parsed) {
      if (parsed.success === false) {
        throw new Error(String(parsed.message ?? `请求失败 code=${String(parsed.code ?? '')}`))
      }
      return 'data' in parsed ? parsed.data : parsed
    }
    return parsed
  }
}

function compileNodes(
  flow: LogicFlow,
  addr: string | undefined,
  schema: PageSchema,
  visiting: Set<string>,
): ExecutableNode[] {
  if (!addr) return []
  const map = flow.flowNodeMap ?? {}
  const node: FlowNode | undefined = map[addr]
  if (!node || visiting.has(addr)) return []
  visiting.add(addr)
  const exec = node.execute
  if (!exec) { visiting.delete(addr); return [] }
  const result: ExecutableNode[] = []
  if (exec.type === 'flow') {
    const sub = exec.targetId ? schema.logic?.flows?.[exec.targetId] : undefined
    const subNodes = sub ? compileNodes(sub, sub.headAddress, schema, visiting) : []
    result.push({ kind: 'flow', address: addr, props: { ...(exec.props ?? {}) }, branches: [], flowNodes: subNodes })
  } else if (exec.logicType === 'condition' || exec.logicType === 'rhombCondition') {
    const branches = (node.next ?? []).map((edge) => ({
      conditionType: edge.conditionType,
      condition: edge.condition,
      nodes: compileNodes(flow, edge.address, schema, visiting),
    }))
    result.push({
      kind: 'logic',
      address: addr,
      logicType: exec.logicType,
      props: { ...(exec.props ?? {}) },
      branches,
      flowNodes: [],
    })
    visiting.delete(addr)
    return result
  } else {
    result.push({
      kind: 'logic',
      address: addr,
      logicType: exec.logicType,
      props: { ...(exec.props ?? {}) },
      branches: [],
      flowNodes: [],
    })
  }
  const nextAddr = node.next?.[0]?.address
  if (nextAddr) result.push(...compileNodes(flow, nextAddr, schema, visiting))
  visiting.delete(addr)
  return result
}

export class PageRuntime {
  private readonly schema: PageSchema
  private readonly options: PageRuntimeOptions
  private readonly globals: Record<string, unknown>
  private readonly formData: Record<string, unknown>
  private readonly nodeState: Record<string, Record<string, unknown>> = {}
  private readonly flowParams: Record<string, unknown> = {}
  private readonly propsVars: Record<string, unknown> = {}
  private readonly overrides: Record<string, Record<string, unknown>> = {}
  private readonly listeners = new Set<() => void>()
  private readonly bindingImpl: MaterialRuntimeBinding
  private version = 0

  constructor(schema: PageSchema, options: PageRuntimeOptions = {}) {
    this.schema = schema
    this.options = options
    const initial: Record<string, unknown> = { ...(schema.context?.global ?? {}) }
    ;(schema.context?.variableList ?? []).forEach((v) => {
      if (v && typeof v.name === 'string' && v.name && 'defaultValue' in v) {
        initial[v.name] = (v as unknown as { defaultValue?: unknown }).defaultValue
      }
    })
    if (options.appCode) initial.appCode = options.appCode
    this.globals = initial
    const seed = isRecord(initial.formData) ? { ...initial.formData } : {}
    this.formData = seed
    this.globals.formData = this.formData
    this.bindingImpl = {
      getField: (name, fallback) => this.getField(name, fallback),
      setField: (name, value) => this.setField(name, value),
      getVariable: (name) => this.getVariable(name),
      setVariable: (name, value) => this.setVariable(name, value),
    }
  }

  getVersion(): number {
    return this.version
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    this.version += 1
    this.listeners.forEach((fn) => fn())
  }

  binding(): MaterialRuntimeBinding {
    return this.bindingImpl
  }

  getField(name: string, fallback?: unknown): unknown {
    if (Object.prototype.hasOwnProperty.call(this.formData, name)) return this.formData[name]
    return fallback
  }

  setField(name: string, value: unknown): void {
    this.formData[name] = value
    this.globals.formData = this.formData
    this.notify()
  }

  getVariable(name: string): unknown {
    if (Object.prototype.hasOwnProperty.call(this.formData, name)) return this.formData[name]
    return this.globals[name]
  }

  setVariable(name: string, value: unknown): void {
    this.globals[name] = value
    this.notify()
  }

  private exprContext(): EvalContext {
    return {
      params: { ...this.formData, formData: this.formData },
      globals: this.globals,
      nodeState: this.nodeState,
      flowParams: this.flowParams,
    }
  }

  resolveProps(nodeId: string): Record<string, unknown> {
    const base = { ...(this.schema.elements?.[nodeId]?.props ?? {}), ...(this.overrides[nodeId] ?? {}) }
    return resolveDeep(base, this.exprContext()) as Record<string, unknown>
  }

  private bindKeys(nodeId: string, event: string): string[] {
    return [`${nodeId}.${event}`, `${nodeId}::${event}`, `${nodeId}::${event}-onEvent`]
  }

  /** 执行某组件事件绑定的所有逻辑流；返回是否命中绑定 */
  async executeEvent(
    nodeId: string,
    event: string,
    payload?: unknown,
  ): Promise<{ handled: boolean; results: unknown[] }> {
    const binds = this.schema.logic?.flowBinds ?? {}
    const keys = this.bindKeys(nodeId, event)
    const flowIds: string[] = []
    keys.forEach((key) => {
      (binds[key] ?? []).forEach((id) => { if (id && !flowIds.includes(id)) flowIds.push(id) })
    })
    if (flowIds.length === 0) return { handled: false, results: [] }
    const payloadObj = isRecord(payload) ? payload : {}
    const baseParams = { ...this.formData, formData: this.formData, ...payloadObj }
    const results: unknown[] = []
    try {
      for (const flowId of flowIds) {
        const res = await this.runFlow(flowId, baseParams)
        results.push(res.last)
      }
      return { handled: true, results }
    } finally {
      this.notify()
    }
  }

  /** 直接执行逻辑流（供工具暴露 / 宿主调用） */
  async executeFlow(flowId: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const merged = { ...this.formData, formData: this.formData, ...params }
    try {
      const res = await this.runFlow(flowId, merged)
      return res.last
    } finally {
      this.notify()
    }
  }

  private async runFlow(flowId: string, params: Record<string, unknown>): Promise<{ last: unknown }> {
    const flow = this.schema.logic?.flows?.[flowId]
    if (!flow) return { last: undefined }
    const nodes = compileNodes(flow, flow.headAddress, this.schema, new Set())
    const ctx: ExecContext = {
      params,
      globals: this.globals,
      nodeState: this.nodeState,
      flowParams: this.flowParams,
      propsVars: this.propsVars,
      stopped: false,
      staged: {},
    }
    let last: unknown
    const res = await this.executeNodes(nodes, ctx)
    last = res.last
    this.commitStaged(ctx)
    return { last }
  }

  private commitStaged(ctx: ExecContext): void {
    Object.entries(ctx.staged).forEach(([address, changes]) => {
      const bucket = this.nodeState[address] ?? (this.nodeState[address] = {})
      Object.assign(bucket, changes)
    })
    ctx.staged = {}
  }

  private async executeNodes(nodes: ExecutableNode[], ctx: ExecContext): Promise<{ last: unknown }> {
    let last: unknown
    for (const node of nodes) {
      if (ctx.stopped) break
      last = await this.executeNode(node, ctx)
      if (ctx.stopped) break
    }
    return { last }
  }

  private async executeNode(node: ExecutableNode, ctx: ExecContext): Promise<unknown> {
    if (node.kind === 'flow') {
      const res = await this.executeNodes(node.flowNodes, ctx)
      return res.last
    }
    let result: unknown
    try {
      result = await this.runLogicNode(node.address, node.logicType ?? 'noop', node.props, ctx)
    } catch (e) {
      if (node.address) {
        const bucket = this.nodeState[node.address] ?? (this.nodeState[node.address] = {})
        bucket.error = e instanceof Error ? e.message : String(e)
      }
      throw e
    }
    if (result !== undefined && result !== null && node.address) {
      const bucket = this.nodeState[node.address] ?? (this.nodeState[node.address] = {})
      bucket.res = result
    }
    if ((node.logicType === 'condition' || node.logicType === 'rhombCondition') && node.branches.length > 0) {
      const hit = this.pickBranch(node, truthy(result), ctx)
      if (hit) await this.executeNodes(hit.nodes, ctx)
    }
    return result
  }

  private pickBranch(
    node: ExecutableNode,
    cond: boolean,
    ctx: ExecContext,
  ): ExecutableNode['branches'][number] | undefined {
    for (const b of node.branches) {
      if (b.condition === 'trueLine' && cond) return b
      if (b.condition === 'falseLine' && !cond) return b
    }
    for (const b of node.branches) {
      if (b.conditionType === 'ifLine') continue
      const v = resolveExpression(b.condition ?? '', { ...ctx, props: node.props }, node.props)
      if (truthy(v)) return b
    }
    return cond ? node.branches[0] : node.branches[node.branches.length - 1]
  }

  private setOverride(target: string, prop: string, value: unknown): void {
    const cur = this.overrides[target] ?? (this.overrides[target] = {})
    cur[prop] = value
  }

  private async runLogicNode(
    address: string | undefined,
    logicType: string,
    rawProps: Record<string, unknown>,
    ctx: ExecContext,
  ): Promise<unknown> {
    const props = rawProps
    const evalProps = (v: unknown) => resolveDeep(v, ctx, props)
    const val = (key: string) => resolveExpression(props[key], ctx, props)
    const strVal = (key: string, fallback = ''): string => {
      const v = val(key)
      return v == null ? fallback : String(v)
    }

    switch (logicType) {
      case 'start':
      case 'noop':
        return null
      case 'subflow': {
        const subId = strVal('flowId') || strVal('targetId')
        if (!subId) return null
        const res = await this.runFlow(subId, ctx.params)
        return res.last
      }
      case 'end':
        ctx.stopped = true
        return null
      case 'condition':
      case 'rhombCondition': {
        const raw = props.expression ?? props.condition
        if (raw == null) return false
        const source = String(raw).trim()
        if (source.includes('${')) return truthy(resolveExpression(source, ctx, props))
        return truthy(evalExpr(source, { ...ctx, props }))
      }
      case 'switchCase': {
        const value = val('expression')
        const cases = props.cases
        if (isRecord(cases)) {
          for (const [k, v] of Object.entries(cases)) {
            const expected = resolveExpression(k, ctx, props)
            if (expected != null && expected === value) return resolveExpression(v, ctx, props)
          }
        }
        return resolveExpression(props.defaultCase, ctx, props)
      }
      case 'setVariables': {
        if (isRecord(props.variables)) {
          const resolved = evalProps(props.variables) as Record<string, unknown>
          Object.assign(ctx.globals, resolved)
          return resolved
        }
        const name = strVal('variable') || strVal('name')
        if (!name) return null
        const value = val('value')
        ctx.globals[name] = value
        return { [name]: value }
      }
      case 'setGlobal': {
        if (isRecord(props.variables)) {
          const resolved = evalProps(props.variables) as Record<string, unknown>
          Object.assign(ctx.globals, resolved)
          return resolved
        }
        const name = strVal('name') || strVal('variable')
        if (!name) return null
        const value = val('value')
        ctx.globals[name] = value
        return { [name]: value }
      }
      case 'setState': {
        const targetAddr = strVal('address') || address || 'page'
        const key = strVal('key') || strVal('stateKey')
        if (!key) return null
        const value = val('value')
        const bucket = this.nodeState[targetAddr] ?? (this.nodeState[targetAddr] = {})
        bucket[key] = value
        return value
      }
      case 'batchUpdate': {
        const arr = props.states
        if (!Array.isArray(arr)) {
          const target = strVal('target')
          if (!target) return null
          const value = evalProps(props.value)
          ctx.globals[target] = value
          return value
        }
        for (const item of arr) {
          if (!isRecord(item)) continue
          const addr = typeof item.address === 'string' ? item.address : address ?? 'page'
          const key = typeof item.key === 'string' ? item.key : ''
          if (!key) continue
          const bucket = ctx.staged[addr] ?? (ctx.staged[addr] = {})
          bucket[key] = resolveExpression(item.value, ctx, props)
        }
        return this.commitStaged(ctx) as unknown
      }
      case 'appendList': {
        const target = strVal('target')
        if (!target) return null
        const existing = ctx.globals[target]
        const list = Array.isArray(existing) ? [...existing] : []
        list.push(val('value'))
        ctx.globals[target] = list
        return list
      }
      case 'message': {
        const type = strVal('type', 'info') || 'info'
        const content = strVal('content')
        this.options.message?.(type, content)
        return null
      }
      case 'openModal': {
        const id = strVal('modalId')
        this.options.openModal?.(id, evalProps(props) as Record<string, unknown>)
        return null
      }
      case 'closeModal': {
        this.options.closeModal?.(strVal('modalId'))
        return null
      }
      case 'jumpLink': {
        const url = strVal('url')
        if (url) this.options.navigate?.(url)
        return null
      }
      case 'interfaceRequest': {
        const url = strVal('url')
        if (!url) return null
        const method = (strVal('method', 'GET') || 'GET').toUpperCase()
        let headers: Record<string, string> = {}
        let headersRaw: unknown = props.headers
        if (headersRaw !== undefined) {
          const resolved = evalProps(headersRaw)
          if (isRecord(resolved)) {
            Object.entries(resolved).forEach(([k, v]) => { if (v != null) headers[k] = String(v) })
          } else if (typeof resolved === 'string' && resolved.trim()) {
            try {
              const parsed = JSON.parse(resolved) as unknown
              if (isRecord(parsed)) Object.entries(parsed).forEach(([k, v]) => { if (v != null) headers[k] = String(v) })
            } catch { /* ignore */ }
          }
        }
        headersRaw = undefined
        const rawBody = props.body !== undefined ? props.body : props.data
        const body = rawBody === undefined ? undefined : evalProps(rawBody)
        const handler =
          this.options.request ??
          createFetchRequest(this.options.fetchImpl, { headers: this.options.headers })
        const res = await handler({ url, method, headers, body })
        const saveTo = strVal('saveTo')
        if (saveTo) ctx.globals[saveTo] = res
        return res
      }
      case 'customScript': {
        const code = strVal('code')
        if (!this.options.script) return null
        return await this.options.script(code, ctx.params)
      }
      case 'setMaterialProperty': {
        const target = strVal('target')
        if (!target) return null
        const value = val('value')
        const prop = strVal('prop')
        if (prop) this.setOverride(target, prop, value)
        ctx.propsVars[`${target}-variable`] = value
        return value
      }
      case 'debug': {
        return props.message !== undefined ? val('message') : val('value')
      }
      case 'timer': {
        const ms = Number(val('ms') ?? 0)
        if (Number.isFinite(ms) && ms > 0) await new Promise((resolve) => setTimeout(resolve, ms))
        return ms
      }
      default:
        return null
    }
  }
}

export function createPageRuntime(schema: PageSchema, options: PageRuntimeOptions = {}): PageRuntime {
  return new PageRuntime(schema, options)
}
