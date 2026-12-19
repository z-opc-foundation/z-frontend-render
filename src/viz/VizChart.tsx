import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { ChartOption } from '../contract/view'
import { normalizeOption, type VizModel } from './model'
import { hitTestCartesian, hitTestPie, layoutChart, type ChartLayout } from './layout'
import { DEFAULT_VIZ_THEME, paint, tooltipModel, type VizTheme, type VizTooltipModel } from './paint'

export interface VizChartProps {
  /** ECharts 形状的 option（与 z-render ChartWidget 同一份输入，视觉全由本引擎决定） */
  option: ChartOption
  /** 显式高度；缺省 100% 撑满父容器（父容器必须有确定高度） */
  height?: number | string
  width?: number | string
  title?: string
  theme?: Partial<VizTheme>
  /** 无障碍描述（默认「数据可视化图表」） */
  ariaLabel?: string
  className?: string
  style?: CSSProperties
  /** 点击图元（拿到的就是当前 governed 的 series/data 下标） */
  onClick?: (info: { kind: 'cartesian' | 'pie'; seriesIndex: number; dataIndex: number; name: string; value: number }) => void
}

interface Size {
  width: number
  height: number
}

/**
 * 自研 Canvas 图表引擎（零依赖，不引 ECharts / zrender）：
 * 模型归一化 → 几何布局 → Canvas 2D 绘制 → 指针命中测试 + DOM tooltip。
 * 输入仍是 ECharts option 的宽松形状，可无缝替换 z-render 的 ChartWidget。
 */
export function VizChart({
  option,
  height = '100%',
  width = '100%',
  title,
  theme,
  ariaLabel = '数据可视化图表',
  className,
  style,
  onClick,
}: VizChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [hover, setHover] = useState<{ seriesIndex: number; dataIndex: number; x: number; y: number } | null>(null)
  const [unsupported, setUnsupported] = useState(false)

  const mergedTheme = useMemo<VizTheme>(() => ({ ...DEFAULT_VIZ_THEME, ...theme }), [theme])
  const model = useMemo<VizModel>(() => normalizeOption(option, title), [option, title])

  // 尺寸跟随容器（ResizeObserver + window resize 双保险，卸载时清理）
  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined
    const measure = (): void => {
      const rect = el.getBoundingClientRect()
      const w = Math.floor(rect.width || el.clientWidth || 0)
      const h = Math.floor(rect.height || el.clientHeight || 0)
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
    }
    measure()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(el)
    }
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const layout = useMemo<ChartLayout | null>(
    () => (size.width > 0 && size.height > 0 ? layoutChart(model, size) : null),
    [model, size],
  )

  // 重绘：只在模型/尺寸/hover/主题变化时跑
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !layout || size.width <= 0 || size.height <= 0) return
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1
    canvas.width = Math.floor(size.width * dpr)
    canvas.height = Math.floor(size.height * dpr)
    canvas.style.width = `${size.width}px`
    canvas.style.height = `${size.height}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      setUnsupported(true)
      return
    }
    setUnsupported(false)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    paint(
      ctx,
      model,
      layout,
      {
        width: size.width,
        height: size.height,
        hoverSeries: hover?.seriesIndex ?? null,
        hoverData: hover?.dataIndex ?? null,
      },
      mergedTheme,
    )
  }, [model, layout, size, hover, mergedTheme])

  const locate = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas || !layout) return null
    const rect = canvas.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    if (layout.kind === 'pie' && layout.pie) {
      const hit = hitTestPie(layout.pie, px, py)
      return hit ? { hit, px, py } : null
    }
    if (layout.cart) {
      const hit = hitTestCartesian(layout.cart, px, py)
      return hit ? { hit, px, py } : null
    }
    return null
  }

  const handleMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const located = locate(e.clientX, e.clientY)
    if (!located) {
      if (hover) setHover(null)
      return
    }
    const { hit } = located
    setHover((prev) =>
      prev && prev.seriesIndex === hit.seriesIndex && prev.dataIndex === hit.dataIndex && prev.x === hit.x && prev.y === hit.y
        ? prev
        : { seriesIndex: hit.seriesIndex, dataIndex: hit.dataIndex, x: hit.x, y: hit.y },
    )
  }

  const handleLeave = (): void => {
    if (hover) setHover(null)
  }

  const handleClick = (): void => {
    if (!onClick || !hover) return
    const kind = layout?.kind === 'pie' ? 'pie' : 'cartesian'
    const name = kind === 'pie'
      ? model.series.find((s) => s.type === 'pie')?.slices[hover.dataIndex]?.name ?? ''
      : model.series[hover.seriesIndex]?.name ?? ''
    const value = kind === 'pie'
      ? (model.series.find((s) => s.type === 'pie')?.slices[hover.dataIndex]?.value ?? 0)
      : (model.series[hover.seriesIndex]?.values[hover.dataIndex] ?? 0)
    onClick({ kind, seriesIndex: hover.seriesIndex, dataIndex: hover.dataIndex, name, value })
  }

  const tooltip: VizTooltipModel | null = hover && layout
    ? tooltipModel(model, layout.kind, hover.seriesIndex, hover.dataIndex)
    : null

  const tooltipStyle: CSSProperties = hover && size.width > 0
    ? {
        left: Math.min(Math.max(8, hover.x + 12), Math.max(8, size.width - 180)),
        top: Math.max(8, hover.y - 12),
      }
    : {}

  return (
    <div
      ref={containerRef}
      className={className}
      data-viz-chart=""
      style={{ position: 'relative', width, height, minHeight: 40, overflow: 'hidden', ...style }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={ariaLabel}
        style={{ display: 'block', width: '100%', height: '100%', cursor: hover ? 'pointer' : 'default' }}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        onClick={handleClick}
      />
      {tooltip ? (
        <div
          data-viz-tooltip=""
          style={{
            position: 'absolute',
            pointerEvents: 'none',
            background: mergedTheme.tooltipBg,
            color: mergedTheme.tooltipText,
            borderRadius: 6,
            padding: '6px 10px',
            fontSize: 12,
            lineHeight: 1.6,
            whiteSpace: 'nowrap',
            zIndex: 5,
            boxShadow: '0 4px 12px rgba(0,0,0,.18)',
            ...tooltipStyle,
          }}
        >
          {tooltip.title ? <div style={{ fontWeight: 600, marginBottom: 2 }}>{tooltip.title}</div> : null}
          {tooltip.rows.map((row, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, background: row.color, display: 'inline-block' }} />
              <span style={{ opacity: 0.85 }}>{row.name}</span>
              <span style={{ fontWeight: 600, marginLeft: 'auto' }}>{row.value}</span>
            </div>
          ))}
        </div>
      ) : null}
      {unsupported ? (
        <div
          data-viz-fallback=""
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: mergedTheme.textMuted,
            fontSize: 12,
          }}
        >
          当前环境不支持 Canvas 2D
        </div>
      ) : null}
    </div>
  )
}
