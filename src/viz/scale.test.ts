import { describe, expect, it } from 'vitest'
import { formatTick, formatValue, linearMap, niceScale } from './scale'

describe('niceStep / niceScale', () => {
  it('1/2/2.5/5×10^n 整步长且覆盖原始范围', () => {
    const s = niceScale(0, 97, 5)
    expect(s.min).toBe(0)
    expect(s.max).toBe(100)
    expect(s.step).toBe(20)
    expect(s.ticks).toEqual([0, 20, 40, 60, 80, 100])
  })

  it('小数范围不漂浮点', () => {
    const s = niceScale(0, 0.95, 5)
    expect(s.step).toBe(0.2)
    expect(s.ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1])
  })

  it('全非负从 0 起，负值向两端外扩', () => {
    expect(niceScale(12, 88, 5).min).toBe(0)
    const neg = niceScale(-17, 42, 5)
    expect(neg.min).toBeLessThanOrEqual(-17)
    expect(neg.max).toBeGreaterThanOrEqual(42)
    expect(neg.ticks).toContain(0)
  })

  it('全零 / 非法输入不崩', () => {
    expect(niceScale(0, 0).ticks.length).toBeGreaterThan(1)
    expect(niceScale(NaN, NaN).max).toBeGreaterThan(0)
    expect(niceScale(5, 5).min).toBe(0)
  })

  it('单值场景给合理刻度', () => {
    const s = niceScale(7, 7)
    expect(s.min).toBe(0)
    expect(s.max).toBeGreaterThanOrEqual(7)
  })
})

describe('linearMap', () => {
  it('线性映射并支持反向（y 轴翻转）', () => {
    expect(linearMap(0, 0, 100, 300, 20)).toBe(300)
    expect(linearMap(100, 0, 100, 300, 20)).toBe(20)
    expect(linearMap(50, 0, 100, 0, 100)).toBe(50)
  })

  it('退化域取中点', () => {
    expect(linearMap(3, 5, 5, 0, 10)).toBe(5)
  })
})

describe('formatTick / formatValue', () => {
  it('中文万/亿压缩', () => {
    expect(formatTick(12000)).toBe('1.2万')
    expect(formatTick(120_000_000)).toBe('1.2亿')
    expect(formatTick(500)).toBe('500')
    expect(formatTick(0.25)).toBe('0.25')
  })

  it('千分位与小数截断', () => {
    expect(formatValue(1234567)).toBe('1,234,567')
    expect(formatValue(3.14159)).toBe('3.14')
    expect(formatValue('x')).toBe('x')
  })
})
