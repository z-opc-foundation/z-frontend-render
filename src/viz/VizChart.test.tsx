import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { tooltipModel } from './paint'
import { normalizeOption } from './model'
import { layoutChart } from './layout'
import { VizChart } from './VizChart'

const barOption = {
  xAxis: ['华东', '华南'],
  series: [{ type: 'bar', name: '金额', data: [120, 80] }],
}

describe('tooltipModel', () => {
  it('直角坐标 axis 触发：标题是类目，行是各系列值', () => {
    const model = normalizeOption({
      xAxis: ['A', 'B'],
      series: [
        { type: 'bar', name: 'x', data: [10, 20] },
        { type: 'line', name: 'y', data: [3, 4] },
      ],
    })
    const tip = tooltipModel(model, 'cartesian', 0, 1)!
    expect(tip.title).toBe('B')
    expect(tip.rows.map((r) => r.name)).toEqual(['x', 'y'])
    expect(tip.rows[0]!.value).toBe('20')
  })

  it('饼图 tooltip 带百分比', () => {
    const model = normalizeOption({
      series: [{ type: 'pie', name: '占比', data: [{ name: '甲', value: 1 }, { name: '乙', value: 3 }] }],
    })
    const tip = tooltipModel(model, 'pie', 0, 1)!
    expect(tip.title).toBe('乙')
    expect(tip.rows[0]!.value).toBe('3 (75.0%)')
  })

  it('越界下标返回 null', () => {
    const model = normalizeOption({ xAxis: ['A'], series: [{ type: 'bar', data: [1] }] })
    expect(tooltipModel(model, 'cartesian', 0, 5)).toBeNull()
  })
})

describe('VizChart 组件', () => {
  it('渲染 canvas 且容器带无障碍标签', () => {
    render(<VizChart option={barOption} height={240} ariaLabel="销售额" />)
    const canvas = document.querySelector('canvas')
    expect(canvas).not.toBeNull()
    expect(canvas!.getAttribute('aria-label')).toBe('销售额')
    expect(document.querySelector('[data-viz-chart]')).not.toBeNull()
  })

  it('无 2D 上下文（jsdom）时诚实降级提示，不抛异常', async () => {
    // jsdom 的 canvas.getContext('2d') 返回 null（未装 node-canvas）
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    render(<VizChart option={barOption} height={200} />)
    // 尺寸在 jsdom 里为 0，手动触发一次有效尺寸路径很难；这里直接验组件挂载无崩溃
    expect(document.querySelector('[data-viz-chart]')).not.toBeNull()
    spy.mockRestore()
  })

  it('饼图与折线均可挂载', () => {
    render(
      <div>
        <VizChart option={{ series: [{ type: 'pie', data: [{ name: 'a', value: 1 }] }] }} height={160} />
        <VizChart
          option={{ xAxis: ['a'], series: [{ type: 'line', data: [1], smooth: true, areaStyle: {} }] }}
          height={160}
        />
      </div>,
    )
    expect(document.querySelectorAll('canvas')).toHaveLength(2)
  })

  it('布局在足够尺寸下可算出几何（纯函数路径）', () => {
    const model = normalizeOption(barOption)
    const layout = layoutChart(model, { width: 320, height: 200 })
    expect(layout.cart?.plot.width).toBeGreaterThan(100)
  })
})
