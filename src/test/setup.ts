import '@testing-library/jest-dom/vitest'

// Node 26 自带全局 localStorage 访问器但未带 --localstorage-file 时返回 undefined，
// vitest 的 jsdom 全局填充会跳过它 ⇒ 这里在缺失时补一个内存版 Storage。
if (typeof window !== 'undefined' && !window.localStorage) {
  const data = new Map<string, string>()
  const storage = {
    get length() {
      return data.size
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null
    },
    setItem(key: string, value: string) {
      data.set(String(key), String(value))
    },
    removeItem(key: string) {
      data.delete(key)
    },
    clear() {
      data.clear()
    },
  }
  Object.defineProperty(window, 'localStorage', {
    value: storage as unknown as Storage,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage as unknown as Storage,
    configurable: true,
    writable: true,
  })
}

// jsdom 没有这几样, antd 组件挂载即报错, 全部补成最小可用实现
class ResizeObserverStub {
  constructor(_callback: ResizeObserverCallback) {}
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class MatchMediaStub {
  readonly matches = false
  readonly media: string
  onchange: ((e: MediaQueryListEvent) => void) | null = null
  constructor(media: string) {
    this.media = media
  }
  addListener(cb: (e: MediaQueryListEvent) => void): void {
    this.onchange = cb
  }
  removeListener(): void {
    this.onchange = null
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return false
  }
}

beforeEach(() => {
  // restoreMocks 只还原不删除: 上一轮的 stub 实现会残留, 每条用例前重新装一遍
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub as unknown as typeof ResizeObserver,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(window, 'matchMedia', {
    value: ((query: string) => new MatchMediaStub(query)) as unknown as typeof window.matchMedia,
    configurable: true,
    writable: true,
  })
  Element.prototype.scrollIntoView = () => {}
  window.scrollTo = () => {}
})
