import { describe, expect, it } from 'vitest'
import { normalizeOption } from './model'
import { hitTestCartesian, hitTestPie, layoutChart } from './layout'

const barModel = normalizeOption({
  xAxis: ['A', 'B', 'C'],
  series: [{ type: 'bar', name: '金额', data: [10, 20, 30] }],
})
const lineModel = normalizeOption({
  xAxis: ['A', 'B', 'C', 'D'],
  series: [
    { type: 'line', name: 'x', data: [10, 20, 15, 30] },
    { type: 'line', name: 'y', data: [5, 8, 12, 9] },
  ],
})
const pieModel = normalizeOption({
  series: [{ type: 'pie', name: '占比', data: [{ name: '甲', value: 25 }, { name: '乙', value: 75 }] }],
})

describe('layoutChart 直角坐标', () => {
  it('柱图几何：3 根柱在绘图区内、柱顶与数值成反比', () => {
    const layout = layoutChart(barModel, { width: 400, height: 240 })
    expect(layout.kind).toBe('cartesian')
    const cart = layout.cart!
    expect(cart.series[0]!.bars).toHaveLength(3)
    expect(cart.xLabels.map((l) => l.label)).toEqual(['A', 'B', 'C'])
    const bars = cart.series[0]!.bars
    expect(bars[0]!.y).toBeGreaterThan(bars[1]!.y) // 10 比 20 更靠下（y 轴向上）
    expect(bars[1]!.y).toBeGreaterThan(bars[2]!.y)
    for (const b of bars) {
      expect(b.x).toBeGreaterThanOrEqual(cart.plot.left - 1)
      expect(b.x + b.width).toBeLessThanOrEqual(cart.plot.right + 1)
      expect(b.y).toBeGreaterThanOrEqual(cart.plot.top - 1)
      expect(b.y + b.height).toBeLessThanOrEqual(cart.plot.bottom + 1)
    }
    expect(cart.yScale.min).toBe(0)
    expect(cart.yScale.max).toBeGreaterThanOrEqual(30)
  })

  it('折线几何：点与列居中，多系列出图例占高', () => {
    const layout = layoutChart(lineModel, { width: 400, height: 240 })
    const cart = layout.cart!
    expect(layout.legendHeight).toBe(30)
    expect(cart.series).toHaveLength(2)
    // 折线 boundaryGap=false：首点在 plot.left，末点在 plot.right
    expect(cart.series[0]!.points[0]!.x).toBeCloseTo(cart.plot.left, 0)
    expect(cart.series[0]!.points[3]!.x).toBeCloseTo(cart.plot.right, 0)
    // 同一系列 10→20 向下（像素增大）
    expect(cart.series[0]!.points[1]!.y).toBeLessThan(cart.series[0]!.points[0]!.y)
  })

  it('堆叠：同 stack 系列顶值叠加，反向柱也合法', () => {
    const model = normalizeOption({
      xAxis: ['A', 'B'],
      series: [
        { type: 'bar', name: 'x', data: [10, -5], stack: 'g' },
        { type: 'bar', name: 'y', data: [4, 3], stack: 'g' },
      ],
    })
    const cart = layoutChart(model, { width: 400, height: 240 }).cart!
    const second = cart.series[1]!.bars
    expect(second).toHaveLength(2)
    expect(second[0]!.height).toBeGreaterThan(0)
    expect(second[1]!.y).toBeLessThanOrEqual(cart.plot.bottom + 1)
  })

  it('空系列仍给坐标系不崩', () => {
    const layout = layoutChart(normalizeOption({}), { width: 300, height: 200 })
    expect(layout.cart?.plot.width).toBeGreaterThan(0)
    expect(layout.cart?.yTicks.length).toBeGreaterThan(0)
  })

  it('显式 yAxis.min/max 尊重边界', () => {
    const model = normalizeOption({
      xAxis: ['A'],
      yAxis: { min: 0, max: 5 },
      series: [{ type: 'bar', data: [3] }],
    })
    const cart = layoutChart(model, { width: 300, height: 200 }).cart!
    expect(cart.yScale.max).toBe(5)
  })
})

describe('layoutChart 环形', () => {
  it('两片总和 360°，百分比正确，内半径留空', () => {
    const layout = layoutChart(pieModel, { width: 300, height: 300 })
    expect(layout.kind).toBe('pie')
    const pie = layout.pie!
    expect(pie.slices).toHaveLength(2)
    expect(pie.slices[0]!.percent).toBeCloseTo(0.25, 5)
    expect(pie.slices[1]!.percent).toBeCloseTo(0.75, 5)
    const sweep = (pie.slices[0]!.endAngle - pie.slices[0]!.startAngle)
      + (pie.slices[1]!.endAngle - pie.slices[1]!.startAngle)
    expect(sweep).toBeCloseTo(Math.PI * 2, 5)
    expect(pie.innerRadius).toBeGreaterThan(0)
    expect(pie.outerRadius).toBeGreaterThan(pie.innerRadius)
  })

  it('零值切片跳过不占角', () => {
    const model = normalizeOption({
      series: [{ type: 'pie', data: [{ name: 'a', value: 10 }, { name: 'b', value: 0 }] }],
    })
    const pie = layoutChart(model, { width: 200, height: 200 }).pie!
    expect(pie.slices).toHaveLength(1)
    expect(pie.slices[0]!.percent).toBe(1)
  })
})

describe('命中测试', () => {
  it('柱顶附近命中对应柱子', () => {
    const cart = layoutChart(barModel, { width: 400, height: 240 }).cart!
    const bar = cart.series[0]!.bars[1]!
    const hit = hitTestCartesian(cart, bar.x + bar.width / 2, bar.y + bar.height / 2)
    expect(hit).not.toBeNull()
    expect(hit!.dataIndex).toBe(1)
    expect(hit!.seriesIndex).toBe(0)
  })

  it('绘图区外返回 null', () => {
    const cart = layoutChart(barModel, { width: 400, height: 240 }).cart!
    expect(hitTestCartesian(cart, 1, 1)).toBeNull()
  })

  it('环形命中：取角度落在对应切片', () => {
    const pie = layoutChart(pieModel, { width: 300, height: 300 }).pie!
    // 第一片从 -90° 起占 90°（右上象限）；取 45° 方向、半径中点
    const r = (pie.innerRadius + pie.outerRadius) / 2
    const x = pie.cx + Math.cos(-Math.PI / 4) * r
    const y = pie.cy + Math.sin(-Math.PI / 4) * r
    const hit = hitTestPie(pie, x, y)
    expect(hit?.dataIndex).toBe(0)
    // 圆心孔内不命中
    expect(hitTestPie(pie, pie.cx, pie.cy)).toBeNull()
  })
})
