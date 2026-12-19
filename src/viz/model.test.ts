import { describe, expect, it } from 'vitest'
import { normalizeOption } from './model'

describe('normalizeOption', () => {
  it('裸 xAxis 数组 → 类目轴；缺 yAxis 给值轴', () => {
    const m = normalizeOption({
      xAxis: ['华东', '华南'],
      series: [{ type: 'bar', name: '金额', data: [10, 20] }],
    })
    expect(m.xAxis.data).toEqual(['华东', '华南'])
    expect(m.xAxis.boundaryGap).toBe(true)
    expect(m.yAxis.type).toBe('value')
    expect(m.series[0]).toMatchObject({ type: 'bar', name: '金额', values: [10, 20] })
    expect(m.legend).toBe(false)
  })

  it('折线 boundaryGap=false；多系列出图例', () => {
    const m = normalizeOption({
      xAxis: ['a', 'b'],
      series: [
        { type: 'line', name: 'x', data: [1, 2] },
        { type: 'line', name: 'y', data: [3, 4] },
      ],
    })
    expect(m.xAxis.boundaryGap).toBe(false)
    expect(m.legend).toBe(true)
    expect(m.series).toHaveLength(2)
  })

  it('data 里的 {value} / 字符串数字 / [x,y] 都能归一', () => {
    const m = normalizeOption({
      xAxis: ['a', 'b', 'c'],
      series: [{ type: 'bar', data: [{ value: 5 }, '7', null] }],
    })
    expect(m.series[0]!.values).toEqual([5, 7, 0])
  })

  it('饼图切片从对象数组提取 name/value', () => {
    const m = normalizeOption({
      series: [{ type: 'pie', name: '占比', data: [{ name: '华东', value: 10 }, { name: '华南', value: 30 }] }],
    })
    expect(m.series[0]!.slices).toEqual([
      { name: '华东', value: 10 },
      { name: '华南', value: 30 },
    ])
  })

  it('散点保留 [x,y] 与 {value:[x,y]} 形状', () => {
    const m = normalizeOption({
      series: [{ type: 'scatter', name: 's', data: [[1, 2], { value: [3, 4] }] }],
    })
    expect(m.series[0]!.points).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ])
    expect(m.series[0]!.values).toEqual([2, 4])
  })

  it('自定义配色 / itemStyle.color / areaStyle / smooth / stack 透传', () => {
    const m = normalizeOption({
      color: ['#111111', '#222222'],
      xAxis: ['a', 'b'],
      series: [
        { type: 'line', name: 's', data: [1, 2], smooth: true, areaStyle: {}, stack: 'g' },
      ],
    })
    expect(m.palette).toEqual(['#111111', '#222222'])
    expect(m.series[0]).toMatchObject({ smooth: true, areaStyle: true, stack: 'g' })
  })

  it('未知系列类型按折线兜底，缺 xAxis 不抛异常', () => {
    const m = normalizeOption({ series: [{ type: 'heatmap', data: [1, 2, 3] }] })
    expect(m.series[0]!.type).toBe('line')
    expect(m.xAxis.data).toEqual(['1', '2', '3'])
  })

  it('空 option 给空模型', () => {
    const m = normalizeOption({})
    expect(m.series).toEqual([])
    expect(m.xAxis.data).toEqual([])
  })
})
