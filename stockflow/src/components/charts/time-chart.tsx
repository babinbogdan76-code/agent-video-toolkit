"use client";

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { axisWidth, niceTicks } from "@/components/charts/ticks";
import {
  type ChartPoint,
  RUNNING_OPACITY,
  SERIES,
  type SeriesKey,
  formatSeriesValue,
} from "@/components/charts/series";
import { formatCompact, formatNumber } from "@/lib/format";

export interface TimeChartProps {
  points: ChartPoint[];
  series: readonly SeriesKey[];
  kind: "line" | "bar";
  label: string;
}

/** Геометрії графіка вистачає звичайного числа. Підписи беруть точне значення з рядка. */
const height = (point: ChartPoint, key: SeriesKey): number | null =>
  point.values[key] === null ? null : Number(point.values[key]);

const tick = { fill: "var(--muted-foreground)", fontSize: 12 };

function ChartTooltip({ point, series }: { point: ChartPoint; series: readonly SeriesKey[] }) {
  return (
    <div className="min-w-40 rounded-xl border bg-popover px-3 py-2.5 text-popover-foreground shadow-lg shadow-black/8">
      <p className="text-xs font-medium">{point.title}</p>
      {point.running && <p className="text-xs text-muted-foreground">{point.running}</p>}
      <dl className="mt-1.5 grid gap-1">
        {series.map((key) => (
          <div key={key} className="flex items-center justify-between gap-5 text-xs">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              {series.length > 1 && (
                <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: SERIES[key].color }} />
              )}
              {SERIES[key].label}
            </dt>
            <dd className="font-semibold tabular-nums">{formatSeriesValue(key, point.values[key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Ряд у часі: лінії для грошей, стовпці для кількості. Одна вісь, тонка сітка, підказка з усіма значеннями.
 * Проміжок, який ще триває, намальовано пунктиром із порожньою точкою або блідішим стовпцем.
 */
export default function TimeChart({ points, series, kind, label }: TimeChartProps) {
  const money = series.some((key) => SERIES[key].format === "money");
  const values = points.flatMap((point) => series.map((key) => height(point, key) ?? 0));
  const running = points.findIndex((point) => point.running);
  const complete = running < 0 ? points.filter((point) => height(point, series[0]!) !== null).length : running;
  const ticks = niceTicks(Math.min(...values), Math.max(...values), { integer: !money });
  const tickText = (value: number): string => (money ? formatCompact(value) : formatNumber(value, { max: 0 }));
  return (
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 208 }}>
      <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} title={label} barCategoryGap="22%">
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis
          dataKey="label"
          tick={tick}
          tickLine={false}
          axisLine={ticks[0]! < 0 ? false : { stroke: "var(--chart-axis)" }}
          minTickGap={14}
          tickMargin={8}
          interval="equidistantPreserveStart"
          height={30}
        />
        <YAxis
          tick={tick}
          tickLine={false}
          axisLine={false}
          width={axisWidth(ticks.map(tickText))}
          tickFormatter={tickText}
          ticks={ticks}
          domain={[ticks[0]!, ticks.at(-1)!]}
          interval={0}
        />
        {ticks[0]! < 0 && <ReferenceLine y={0} stroke="var(--chart-axis)" />}
        <Tooltip
          isAnimationActive={false}
          cursor={
            kind === "line" ? { stroke: "var(--chart-axis)", strokeWidth: 1 } : { fill: "var(--muted)", opacity: 0.6 }
          }
          wrapperStyle={{ zIndex: 20, outline: "none" }}
          content={({ active, payload }) => {
            const point = active ? (payload?.[0]?.payload as ChartPoint | undefined) : undefined;
            return point && series.some((key) => point.values[key] !== null) ? (
              <ChartTooltip point={point} series={series} />
            ) : null;
          }}
        />
        {kind === "line" &&
          running >= 0 &&
          series.map((key) => (
            <Line
              key={`${key}-running`}
              type="linear"
              dataKey={(point: ChartPoint) =>
                point.running || point === points[running - 1] ? height(point, key) : null
              }
              stroke={SERIES[key].color}
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={({ key: id, cx, cy, payload }) =>
                (payload as ChartPoint).running ? (
                  <circle
                    key={id}
                    cx={cx}
                    cy={cy}
                    r={3.5}
                    fill="var(--card)"
                    stroke={SERIES[key].color}
                    strokeWidth={2}
                  />
                ) : (
                  <g key={id} />
                )
              }
              activeDot={{ r: 5, fill: SERIES[key].color, stroke: "var(--card)", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        {series.map((key) =>
          kind === "line" ? (
            <Line
              key={key}
              type="linear"
              dataKey={(point: ChartPoint) => (point.running ? null : height(point, key))}
              name={SERIES[key].label}
              stroke={SERIES[key].color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              dot={complete === 1 ? { r: 4, fill: SERIES[key].color, strokeWidth: 0 } : false}
              activeDot={{ r: 5, fill: SERIES[key].color, stroke: "var(--card)", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ) : (
            <Bar
              key={key}
              dataKey={(point: ChartPoint) => height(point, key)}
              name={SERIES[key].label}
              fill={SERIES[key].color}
              maxBarSize={24}
              radius={[4, 4, 0, 0]}
              shape={(props) => (
                <Rectangle {...props} fillOpacity={(props.payload as ChartPoint).running ? RUNNING_OPACITY : 1} />
              )}
              isAnimationActive={false}
            />
          ),
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
