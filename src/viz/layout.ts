import { formatTick, niceScale, type NiceScale } from './scale'
import { pieSeries, type VizModel } from './model'

/** 布局算术：模型 → 像素几何。纯函数、不碰 DOM，可在 jsdom 里直接断言。 */

export interface PlotRect {
  left: number
  top: number
  width: number
  height: number
  right: number
  bottom: number
}

export interface CartPoint {
  x: number
  y: number
}

export interface CartBar {
  x: number
  y: number
  width: number
  height: number
}

export interface CartSeriesLayout {
  index: number
  points: CartPoint[]
  bars: CartBar[]
}

export interface CartLayout {
  plot: PlotRect
  xLabels: Array<{ label: string; x: number }>
  yTicks: Array<{ label: string; y: number; value: number }>
  series: CartSeriesLayout[]
  yScale: NiceScale
  band: number
}

export interface PieSliceLayout {
  index: number
  name: string
  value: number
  percent: number
  startAngle: number
  endAngle: number
  path: Array<{ x: number; y: number }>
}

export interface PieLayout {
  cx: number
  cy: number
  outerRadius: number
  innerRadius: number
  slices: PieSliceLayout[]
}

export interface ChartLayout {
  kind: 'cartesian' | 'pie'
  legendHeight: number
  cart?: CartLayout
  pie?: PieLayout
}

/** 图例占高：多系列时留一条顶栏（与 ECharts grid.top = 36 的观感对齐）。 */
export function legendHeight(model: VizModel): number {
  return model.legend ? 30 : 8
}

function allValues(model: VizModel): number[] {
  const out: number[] = []
  for (const s of model.series) {
    if (s.type === 'pie') continue
    for (const v of s.values) out.push(v)
    for (const p of s.points) out.push(p.y)
  }
  return out
}

/**
 * 堆叠累计：同 stack 名的系列按索引叠加；返回每个系列每个点的底值与顶值。
 * 不堆的系列底值为 0。
 */
function stackBounds(model: VizModel): Array<{ base: number[]; top: number[] }> {
  const stacks = new Map<string, number[]>()
  return model.series.map((s) => {
    const n = s.values.length
    if (s.type === 'pie' || !s.stack) {
      return { base: new Array<number>(n).fill(0), top: s.values.slice() }
    }
    const acc = stacks.get(s.stack) ?? new Array<number>(n).fill(0)
    const base: number[] = []
    const top: number[] = []
    for (let i = 0; i < n; i++) {
      const b = acc[i] ?? 0
      const v = s.values[i] ?? 0
      base.push(b)
      top.push(b + v)
    }
    for (let i = 0; i < n; i++) {
      const next = (acc[i] ?? 0) + (s.values[i] ?? 0)
      acc[i] = next
    }
    stacks.set(s.stack, acc)
    return { base, top }
  })
}

export interface LayoutSize {
  width: number
  height: number
}

/**
 * 计算整图几何。
 * - 直角坐标：左侧留 y 轴标签宽度、底部留 x 轴标签高、顶部留图例；
 * - 饼图：不占坐标区，居中环形；
 * - 没有任何数值系列时仍给空坐标系，不抛异常。
 */
export function layoutChart(model: VizModel, size: LayoutSize): ChartLayout {
  const width = Math.max(40, size.width)
  const height = Math.max(40, size.height)
  const lh = legendHeight(model)
  const hasPie = model.series.some((s) => s.type === 'pie')
  const hasCartesian = model.series.some((s) => s.type !== 'pie')

  if (hasPie && !hasCartesian) {
    const top = lh
    const available = Math.min(width - 24, height - top - 30)
    const outerRadius = Math.max(20, Math.min(available / 2, Math.min(width, height) * 0.36))
    return {
      kind: 'pie',
      legendHeight: lh,
      pie: pieLayout(model, width / 2, top + (height - top) / 2, outerRadius, outerRadius * 0.62),
    }
  }

  const bounds = stackBounds(model)
  let rawMin = Infinity
  let rawMax = -Infinity
  for (const b of bounds) {
    for (let i = 0; i < b.top.length; i++) {
      const top = b.top[i] ?? 0
      const base = b.base[i] ?? 0
      if (top < rawMin) rawMin = top
      if (top > rawMax) rawMax = top
      if (base < rawMin) rawMin = base
      if (base > rawMax) rawMax = base
    }
  }
  for (const p of model.series.flatMap((s) => s.points)) {
    if (p.y < rawMin) rawMin = p.y
    if (p.y > rawMax) rawMax = p.y
  }
  if (!Number.isFinite(rawMin)) rawMin = 0
  if (!Number.isFinite(rawMax)) rawMax = 0
  // 只有类目轴（x 轴自定义类目）：数值轴以数据范围推 nice scale
  if (allValues(model).length === 0) rawMax = 1
  const yScale = niceScale(rawMin, rawMax, 5)
  const min = model.yAxis.min ?? yScale.min
  const max = model.yAxis.max ?? yScale.max
  const ticks = model.yAxis.min != null || model.yAxis.max != null
    ? niceScale(min, max, 5).ticks.filter((t) => t >= min && t <= max)
    : yScale.ticks

  const tickLabels = ticks.map((t) => formatTick(t))
  const maxLabelLen = Math.max(2, ...tickLabels.map((s) => s.length))
  const left = 12 + maxLabelLen * 7 + 8
  const bottom = 28
  const top = lh + 8
  const right = 14
  const plot: PlotRect = {
    left,
    top,
    width: Math.max(10, width - left - right),
    height: Math.max(10, height - top - bottom),
    right: width - right,
    bottom: height - bottom,
  }

  const categories = model.xAxis.data
  const n = Math.max(1, categories.length)
  const band = plot.width / n
  const yPx = (value: number): number => {
    const t = max === min ? 0.5 : (value - min) / (max - min)
    return plot.bottom - t * plot.height
  }

  const categoryX = (i: number): number => {
    if (model.xAxis.boundaryGap) return plot.left + band * (i + 0.5)
    if (n === 1) return plot.left + plot.width / 2
    return plot.left + (plot.width * i) / (n - 1)
  }

  const xLabels = categories.map((label, i) => ({ label, x: categoryX(i) }))
  const yTicks = ticks.map((value, i) => ({ label: tickLabels[i] ?? '', y: yPx(value), value }))

  const barSeries = model.series.filter((s) => s.type === 'bar')
  const barGroupWidth = band * 0.64
  const barCount = Math.max(1, barSeries.length)
  const barWidth = Math.max(2, barGroupWidth / barCount)

  const seriesLayouts: CartSeriesLayout[] = model.series.map((s, idx) => {
    const bound = bounds[idx] ?? { base: [], top: [] }
    const points: CartPoint[] = []
    const bars: CartBar[] = []
    if (s.type === 'scatter') {
      for (const p of s.points) {
        const x = model.xAxis.data.length > 0 && Number.isInteger(p.x) && p.x >= 0 && p.x < model.xAxis.data.length
          ? categoryX(p.x)
          : plot.left + ((p.x - (rawMin === 0 ? 0 : p.x)) / Math.max(1, Math.max(...s.points.map((q) => q.x), 1) - Math.min(0, ...s.points.map((q) => q.x)))) * plot.width
        points.push({ x, y: yPx(p.y) })
      }
    } else {
      for (let i = 0; i < s.values.length; i++) {
        const x = categoryX(i)
        if (s.type === 'bar') {
          const barIdx = barSeries.indexOf(s)
          const groupLeft = x - barGroupWidth / 2
          const bx = groupLeft + barIdx * barWidth
          const baseVal = bound.base[i] ?? 0
          const topVal = bound.top[i] ?? 0
          const yTop = yPx(Math.max(baseVal, topVal))
          const yBottom = yPx(Math.min(baseVal, topVal))
          bars.push({ x: bx + 1, y: yTop, width: Math.max(1, barWidth - 2), height: Math.max(0, yBottom - yTop) })
          points.push({ x, y: yTop })
        } else {
          points.push({ x, y: yPx(bound.top[i] ?? 0) })
        }
      }
    }
    return { index: idx, points, bars }
  })

  return {
    kind: 'cartesian',
    legendHeight: lh,
    cart: { plot, xLabels, yTicks, series: seriesLayouts, yScale: { min, max, step: yScale.step, ticks }, band },
  }
}

/** 环形布局：从 -90°（12 点方向）顺时针排布，零值切片跳过但仍保留下标对齐。 */
export function pieLayout(
  model: VizModel,
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
): PieLayout {
  const pie = pieSeries(model)
  const slices: PieSliceLayout[] = []
  if (!pie) return { cx, cy, outerRadius, innerRadius, slices }
  const total = pie.slices.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  let angle = -Math.PI / 2
  pie.slices.forEach((slice, index) => {
    if (total <= 0 || slice.value <= 0) return
    const sweep = (slice.value / total) * Math.PI * 2
    const start = angle
    const end = angle + sweep
    slices.push({
      index,
      name: slice.name,
      value: slice.value,
      percent: slice.value / total,
      startAngle: start,
      endAngle: end,
      path: arcPath(cx, cy, outerRadius, innerRadius, start, end),
    })
    angle = end
  })
  return { cx, cy, outerRadius, innerRadius, slices }
}

/** 生成环形切片多边形顶点（外弧顺时针 + 内弧逆时针）；纯点集，canvas 与 SVG 都能用。 */
export function arcPath(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  start: number,
  end: number,
  segments = 48,
): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = []
  const sweep = end - start
  const steps = Math.max(2, Math.ceil((sweep / (Math.PI * 2)) * segments))
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps
    points.push({ x: cx + Math.cos(a) * outer, y: cy + Math.sin(a) * outer })
  }
  for (let i = steps; i >= 0; i--) {
    const a = start + (sweep * i) / steps
    points.push({ x: cx + Math.cos(a) * inner, y: cy + Math.sin(a) * inner })
  }
  return points
}

/** 命中测试：点到最近图元（tooltip 用）。返回系列下标与数据下标。 */
export interface HitResult {
  kind: 'cartesian' | 'pie'
  seriesIndex: number
  dataIndex: number
  x: number
  y: number
}

export function hitTestCartesian(
  layout: CartLayout,
  px: number,
  py: number,
  tolerance = 18,
): HitResult | null {
  const { plot } = layout
  if (px < plot.left - tolerance || px > plot.right + tolerance || py < plot.top - tolerance || py > plot.bottom + tolerance) {
    return null
  }
  let best: { dist: number; seriesIndex: number; dataIndex: number; x: number; y: number } | null = null
  const consider = (seriesIndex: number, dataIndex: number, x: number, y: number, dist: number): void => {
    if (!best || dist < best.dist) best = { dist, seriesIndex, dataIndex, x, y }
  }
  for (const s of layout.series) {
    s.bars.forEach((b, i) => {
      const inside = px >= b.x && px <= b.x + b.width && py >= b.y && py <= b.y + b.height
      if (inside) {
        consider(s.index, i, b.x + b.width / 2, b.y, 0)
      } else {
        const dx = Math.max(b.x - px, 0, px - (b.x + b.width))
        const dy = Math.max(b.y - py, 0, py - (b.y + b.height))
        const dist = Math.hypot(dx, dy)
        if (dist <= tolerance) consider(s.index, i, b.x + b.width / 2, b.y, dist + 1)
      }
    })
    s.points.forEach((p, i) => {
      // 柱状系列 points 对齐到柱顶中部，已被柱命中覆盖；折线/散点按点距
      const dist = Math.hypot(p.x - px, p.y - py)
      if (dist <= tolerance) consider(s.index, i, p.x, p.y, Math.max(0, dist - 2))
    })
  }
  if (!best) {
    // 类目轴最近列（整列 hover 都能带出 tooltip，观感对齐 ECharts axis 触发）
    const idx = Math.min(layout.xLabels.length - 1, Math.floor((px - plot.left) / layout.band))
    if (idx >= 0 && layout.xLabels[idx]) {
      const x = layout.xLabels[idx]!.x
      return { kind: 'cartesian', seriesIndex: 0, dataIndex: idx, x, y: py }
    }
    return null
  }
  const hit = best as { seriesIndex: number; dataIndex: number; x: number; y: number }
  return { kind: 'cartesian', seriesIndex: hit.seriesIndex, dataIndex: hit.dataIndex, x: hit.x, y: hit.y }
}

export function hitTestPie(layout: PieLayout, px: number, py: number): HitResult | null {
  const dx = px - layout.cx
  const dy = py - layout.cy
  const dist = Math.hypot(dx, dy)
  if (dist < layout.innerRadius || dist > layout.outerRadius) return null
  let angle = Math.atan2(dy, dx)
  // 归一化到 [-π/2, 3π/2)
  while (angle < -Math.PI / 2) angle += Math.PI * 2
  while (angle >= Math.PI * 1.5) angle -= Math.PI * 2
  for (const slice of layout.slices) {
    if (angle >= slice.startAngle && angle <= slice.endAngle) {
      return { kind: 'pie', seriesIndex: 0, dataIndex: slice.index, x: px, y: py }
    }
  }
  return null
}
