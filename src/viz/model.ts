import type { ChartOption } from '../contract/view'
import { DEFAULT_PALETTE } from '../charts/option'

/**
 * 自研图表模型的归一化：把后端宽松的 ChartOption 收成引擎内部确定形状。
 * 与 ECharts 语义对齐（category 轴 / value 轴 / pie data），但只保留引擎真画得出来的子集；
 * 未识别字段直接忽略，不抛异常 —— 后端先加了新字段时老引擎降级渲染而不是白屏。
 */

export interface VizAxis {
  type: 'category' | 'value'
  data: string[]
  name?: string
  boundaryGap: boolean
  /** 值轴是否显式指定了 min/max（缺省由数据推 nice scale） */
  min?: number
  max?: number
}

export interface VizSeriesPoint {
  x: number
  y: number
}

export interface VizSeries {
  type: 'line' | 'bar' | 'pie' | 'scatter'
  name: string
  /** 类目轴/散点：数值数组（与 xAxis.data 对齐或 [x,y] 对） */
  values: number[]
  /** 饼图条目 */
  slices: Array<{ name: string; value: number }>
  /** 散点条目（与 values 并行保留原始 x） */
  points: VizSeriesPoint[]
  color?: string
  smooth: boolean
  areaStyle: boolean
  stack?: string
}

export interface VizModel {
  series: VizSeries[]
  xAxis: VizAxis
  yAxis: VizAxis
  palette: string[]
  legend: boolean
  tooltip: boolean
  title?: string
  showSymbol: boolean
}

type RawSeries = Record<string, unknown>

function asSeriesList(raw: ChartOption['series']): RawSeries[] {
  if (raw == null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  return list.filter((s): s is RawSeries => s != null && typeof s === 'object')
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  if (typeof v === 'string') {
    const n = Number(v)
    return Number.isFinite(n) ? n : 0
  }
  if (Array.isArray(v)) {
    // [x, y] 或 {value: number}
    const last = v[v.length - 1]
    return toNumber(last)
  }
  if (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
    return toNumber((v as Record<string, unknown>).value)
  }
  return 0
}

function toPoint(v: unknown, index: number): VizSeriesPoint {
  if (Array.isArray(v) && v.length >= 2) {
    return { x: toNumber(v[0]), y: toNumber(v[1]) }
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const value = o.value
    if (Array.isArray(value) && value.length >= 2) {
      return { x: toNumber(value[0]), y: toNumber(value[1]) }
    }
    if (typeof o.x === 'number' || typeof o.y === 'number') {
      return { x: toNumber(o.x), y: toNumber(o.y) }
    }
    return { x: index, y: toNumber(value) }
  }
  return { x: index, y: toNumber(v) }
}

function axisData(axis: unknown): string[] | null {
  if (axis == null) return null
  if (Array.isArray(axis)) {
    return axis.map((v) => (v == null ? '' : typeof v === 'object' ? String((v as { value?: unknown }).value ?? '') : String(v)))
  }
  if (typeof axis === 'object') {
    const data = (axis as { data?: unknown }).data
    if (Array.isArray(data)) return axisData(data)
    if (data != null) return [String(data)]
    return []
  }
  return null
}

function axisOptions(axis: unknown): { name?: string; min?: number; max?: number } {
  if (axis && typeof axis === 'object' && !Array.isArray(axis)) {
    const o = axis as Record<string, unknown>
    return {
      name: typeof o.name === 'string' ? o.name : undefined,
      min: typeof o.min === 'number' ? o.min : undefined,
      max: typeof o.max === 'number' ? o.max : undefined,
    }
  }
  return {}
}

/** 宽松 option → 引擎模型。pie 时 xAxis/yAxis 仍给空壳，调用方按 series.type 分流。 */
export function normalizeOption(option: ChartOption, title?: string): VizModel {
  const rawList = asSeriesList(option.series)
  const palette = Array.isArray(option.color)
    ? (option.color as unknown[]).filter((c): c is string => typeof c === 'string')
    : []
  const colors = palette.length > 0 ? palette : DEFAULT_PALETTE

  const series: VizSeries[] = rawList.map((raw, idx) => {
    const type = typeof raw.type === 'string' ? raw.type.toLowerCase() : 'line'
    const name = typeof raw.name === 'string' ? raw.name : `系列${idx + 1}`
    const rawData = Array.isArray(raw.data) ? (raw.data as unknown[]) : []
    const normalizedType: VizSeries['type'] =
      type === 'bar' ? 'bar' : type === 'pie' ? 'pie' : type === 'scatter' || type === 'effectscatter' ? 'scatter' : 'line'
    let slices: VizSeries['slices'] = []
    let points: VizSeriesPoint[] = []
    let values: number[] = []
    if (normalizedType === 'pie') {
      slices = rawData.map((item, i) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const o = item as Record<string, unknown>
          return { name: typeof o.name === 'string' ? o.name : `项${i + 1}`, value: toNumber(o.value) }
        }
        return { name: `项${i + 1}`, value: toNumber(item) }
      })
      values = slices.map((s) => s.value)
    } else if (normalizedType === 'scatter') {
      points = rawData.map((item, i) => toPoint(item, i))
      const cats = axisData(option.xAxis)
      if (cats && cats.length > 0) {
        // 类目散点：[类别名, 数值] 时把类别映射回下标
        points = points.map((p, i) => {
          const rawItem = rawData[i]
          if (Array.isArray(rawItem) && typeof rawItem[0] === 'string') {
            const pos = cats.indexOf(rawItem[0])
            return { x: pos >= 0 ? pos : p.x, y: p.y }
          }
          return p
        })
      }
      values = points.map((p) => p.y)
    } else {
      values = rawData.map((v) => toNumber(v))
      points = values.map((y, i) => ({ x: i, y }))
    }
    const color = typeof raw.itemStyle === 'object' && raw.itemStyle != null
      ? (typeof (raw.itemStyle as Record<string, unknown>).color === 'string'
        ? ((raw.itemStyle as Record<string, unknown>).color as string)
        : undefined)
      : typeof raw.color === 'string'
        ? (raw.color as string)
        : undefined
    const areaStyle = raw.areaStyle != null
    const smooth = raw.smooth === true || (typeof raw.smooth === 'number' && raw.smooth > 0)
    return {
      type: normalizedType,
      name,
      values,
      slices,
      points,
      color,
      smooth,
      areaStyle,
      stack: typeof raw.stack === 'string' ? raw.stack : undefined,
    }
  })

  const cats = axisData(option.xAxis)
  const xOpt = axisOptions(option.xAxis)
  const yOpt = axisOptions(option.yAxis)
  const hasPie = series.some((s) => s.type === 'pie')
  const isBar = series.some((s) => s.type === 'bar')
  const maxLen = series.reduce((m, s) => Math.max(m, s.values.length), 0)
  const xData = cats && cats.length > 0
    ? cats
    : Array.from({ length: cats && cats.length === 0 ? maxLen : hasPie ? 0 : maxLen }, (_, i) => String(i + 1))

  const xAxis: VizAxis = {
    type: 'category',
    data: xData,
    name: xOpt.name,
    boundaryGap: isBar || (!cats && maxLen === 0),
  }
  const yAxis: VizAxis = {
    type: 'value',
    data: [],
    name: yOpt.name,
    boundaryGap: false,
    min: yOpt.min,
    max: yOpt.max,
  }
  const showSymbol = rawList.some((r) => r.showSymbol !== false && String(r.type ?? '').toLowerCase() !== 'bar')
  return {
    series,
    xAxis,
    yAxis,
    palette: colors,
    legend: series.length > 1,
    tooltip: true,
    title,
    showSymbol,
  }
}

export function seriesColor(model: VizModel, index: number): string {
  const s = model.series[index]
  if (s?.color) return s.color
  return model.palette[index % model.palette.length] ?? '#1677ff'
}

export function pieSliceColor(model: VizModel, sliceIndex: number): string {
  return model.palette[sliceIndex % model.palette.length] ?? '#1677ff'
}

/** 饼图第一条 series（模型只取第一条 pie）。 */
export function pieSeries(model: VizModel): VizSeries | undefined {
  return model.series.find((s) => s.type === 'pie')
}
