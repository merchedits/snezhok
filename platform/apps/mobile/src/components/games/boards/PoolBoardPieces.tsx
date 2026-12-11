import { POOL_GEOMETRY, type PoolBall, type PoolLastShot } from "@snezhok/game-engine";
import { Circle as SkiaCircle, Group, Rect as SkiaRect, select, Text as SkiaText, type SkFont } from "@shopify/react-native-skia";
import { useDerivedValue, type SharedValue } from "react-native-reanimated";
import { Circle as SvgCircle, Rect as SvgRect, Text as SvgText } from "react-native-svg";

export const BALL_COLORS: Record<number, string> = {
  1: "#F5D04C", 2: "#3479D2", 3: "#D64C49", 4: "#8255B7", 5: "#EA812B", 6: "#3B9B69", 7: "#7C2830", 8: "#17131A",
  9: "#F5D04C", 10: "#3479D2", 11: "#D64C49", 12: "#8255B7", 13: "#EA812B", 14: "#3B9B69", 15: "#7C2830",
};
export const POCKETS = POOL_GEOMETRY.pockets;

export interface PoolBallTrack {
  ball: PoolBall;
  x: number[];
  y: number[];
  opacity: number[];
}

export function PoolBallGlyph({ ball }: { ball: PoolBall }) {
  const color = ball.id === 0 ? "#FFFDF7" : BALL_COLORS[ball.id] ?? "#17131A";
  const x = clamp(ball.x, POOL_GEOMETRY.minX, POOL_GEOMETRY.maxX) * 1000;
  const y = clamp(ball.y, POOL_GEOMETRY.minY, POOL_GEOMETRY.maxY) * 1000;
  const radius = POOL_GEOMETRY.ballRadius * 1000;
  return <>
    <SvgCircle cx={x} cy={y} r={radius} fill={ball.kind === "stripe" ? "#FFFDF7" : color} stroke="#17131A" strokeWidth="2" />
    {ball.kind === "stripe" ? <SvgRect x={x - radius + 1} y={y - 7} width={(radius - 1) * 2} height="14" rx="4" fill={color} /> : null}
    {ball.id > 0 ? <SvgCircle cx={x} cy={y} r="7" fill="#FFFDF7" /> : null}
    {ball.id > 0 ? <SvgText x={x} y={y + 3.3} fill="#17131A" fontSize="8" fontWeight="900" textAnchor="middle">{ball.id}</SvgText> : null}
    <SvgCircle cx={x - radius * 0.32} cy={y - radius * 0.32} r={radius * 0.2} fill="rgba(255,255,255,0.48)" />
  </>;
}

export function AnimatedSkiaPoolBall({ track, progress, tableWidth, font }: { track: PoolBallTrack; progress: SharedValue<number>; tableWidth: number; font: SkFont | null }) {
  const radius = POOL_GEOMETRY.ballRadius * tableWidth;
  const color = track.ball.id === 0 ? "#FFFDF7" : BALL_COLORS[track.ball.id] ?? "#17131A";
  const label = String(track.ball.id);
  const labelBounds = font?.measureText(label);
  const labelWidth = labelBounds?.width ?? 0;
  const metrics = font?.getMetrics();
  const labelBaselineOffset = metrics ? -(metrics.ascent + metrics.descent) / 2 : 0;
  const sample = useDerivedValue(() => {
    const last = track.x.length - 1;
    const exact = Math.max(0, Math.min(last, progress.value * last));
    const left = Math.floor(exact);
    const right = Math.min(last, left + 1);
    const fraction = exact - left;
    const cx = ((track.x[left] ?? 0) + ((track.x[right] ?? 0) - (track.x[left] ?? 0)) * fraction) * tableWidth;
    const cy = ((track.y[left] ?? 0) + ((track.y[right] ?? 0) - (track.y[left] ?? 0)) * fraction) * tableWidth;
    const opacity = (track.opacity[left] ?? 0) + ((track.opacity[right] ?? 0) - (track.opacity[left] ?? 0)) * fraction;
    return {
      cx,
      cy,
      opacity,
      stripeX: cx - radius * 0.94,
      stripeY: cy - radius * 0.28,
      spotRadius: radius * 0.43,
      highlightX: cx - radius * 0.31,
      highlightY: cy - radius * 0.31,
      textX: cx - labelWidth / 2,
      textY: cy + labelBaselineOffset,
    };
  }, [labelBaselineOffset, labelWidth, progress, radius, tableWidth, track.opacity, track.x, track.y]);
  const cx = select(sample, "cx");
  const cy = select(sample, "cy");

  return <Group opacity={select(sample, "opacity")}>
    <SkiaCircle cx={cx} cy={cy} r={radius} color={track.ball.kind === "stripe" ? "#FFFDF7" : color} />
    <SkiaCircle cx={cx} cy={cy} r={radius} color="#17131A" style="stroke" strokeWidth={Math.max(0.7, radius * 0.12)} />
    {track.ball.kind === "stripe" ? <SkiaRect x={select(sample, "stripeX")} y={select(sample, "stripeY")} width={radius * 1.88} height={radius * 0.56} color={color} /> : null}
    {track.ball.id > 0 ? <SkiaCircle cx={cx} cy={cy} r={select(sample, "spotRadius")} color="#FFFDF7" /> : null}
    {track.ball.id > 0 && font ? <SkiaText x={select(sample, "textX")} y={select(sample, "textY")} text={label} font={font} color="#17131A" /> : null}
    <SkiaCircle cx={select(sample, "highlightX")} cy={select(sample, "highlightY")} r={radius * 0.2} color="rgba(255,255,255,0.5)" />
  </Group>;
}

export function buildPoolTracks(frames: PoolBall[][]): PoolBallTrack[] {
  const first = frames[0] ?? [];
  return first.map((ball) => ({
    ball,
    x: frames.map((frame) => frame.find((candidate) => candidate.id === ball.id)?.x ?? ball.x),
    y: frames.map((frame) => frame.find((candidate) => candidate.id === ball.id)?.y ?? ball.y),
    opacity: frames.map((frame) => frame.find((candidate) => candidate.id === ball.id)?.pocketed ? 0 : 1),
  }));
}

export function firstPocketEvent(frames: PoolBall[][], pocketed: number[], duration: number) {
  if (frames.length < 2 || pocketed.length === 0) return null;
  for (let index = 1; index < frames.length; index += 1) {
    for (const id of pocketed) {
      const before = frames[index - 1]?.find((ball) => ball.id === id);
      const after = frames[index]?.find((ball) => ball.id === id);
      if (before && after?.pocketed && !before.pocketed) {
        return {
          delay: Math.round((index / (frames.length - 1)) * duration),
          pocket: nearestPocket(before),
        };
      }
    }
  }
  return null;
}

export function nearestPocket(ball: Pick<PoolBall, "x" | "y">) {
  return POCKETS.reduce((nearest, pocket) => Math.hypot(ball.x - pocket[0], ball.y - pocket[1]) < Math.hypot(ball.x - nearest[0], ball.y - nearest[1]) ? pocket : nearest);
}

export function sameShot(first: PoolLastShot, second: PoolLastShot) {
  return Math.abs(first.angle - second.angle) < 0.0001 && Math.abs(first.power - second.power) < 0.0001 && first.shooterId === second.shooterId;
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
