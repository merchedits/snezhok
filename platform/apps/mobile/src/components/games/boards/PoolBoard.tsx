import { POOL_GEOMETRY, tracePoolShot, type PoolBall, type PoolLastShot, type PoolState } from "@snezhok/game-engine";
import { Canvas, useFont } from "@shopify/react-native-skia";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type GestureResponderEvent, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedProps, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Circle as SvgCircle, Line as SvgLine, Rect as SvgRect } from "react-native-svg";

import { poolCueStrikeTiming, poolPlaybackDuration, poolPullPoint, poolShotFromPull } from "../../../domains/games/gamePresentation";
import { usePalette } from "../../../hooks/usePalette";
import { AnimatedSkiaPoolBall, buildPoolTracks, clamp, firstPocketEvent, POCKETS, PoolBallGlyph, sameShot } from "./PoolBoardPieces";

const AnimatedCueLine = Animated.createAnimatedComponent(SvgLine);

interface PoolPlayback {
  key: number;
  frames: PoolBall[][];
  finalBalls: PoolBall[];
  pocketed: number[];
  duration: number;
}

export const PoolBoard = memo(function PoolBoard({ state, meId, busy, run, language }: { state: PoolState; meId: string; busy: boolean; run: (action: string, payload?: Record<string, unknown>) => Promise<boolean>; language: "ru" | "en" }) {
  const palette = usePalette();
  const { width } = useWindowDimensions();
  const tableWidth = Math.min(Math.max(244, width - 68), 360);
  const cue = state.balls.find((ball) => ball.id === 0)!;
  const ballInHand = state.ballInHandUserId === meId;
  const [placing, setPlacing] = useState(ballInHand);
  const [cuePosition, setCuePosition] = useState({ x: cue.x, y: cue.y });
  const [pull, setPull] = useState<{ x: number; y: number } | null>(null);
  const [visualBalls, setVisualBalls] = useState<PoolBall[]>(state.balls);
  const [playback, setPlayback] = useState<PoolPlayback | null>(null);
  const [playbackRunning, setPlaybackRunning] = useState(false);
  const [pocketBurst, setPocketBurst] = useState<{ x: number; y: number; key: number } | null>(null);
  const previousState = useRef(state);
  const animationProgress = useSharedValue(0);
  const cueStrikeProgress = useSharedValue(0);
  const cueStrikeVisible = useSharedValue(0);
  const cueStrikeAngle = useSharedValue(0);
  const cueStrikePower = useSharedValue(0.12);
  const cueStrikeX = useSharedValue(cue.x);
  const cueStrikeY = useSharedValue(cue.y);
  const ballFont = useFont(require("@expo-google-fonts/onest/900Black/Onest_900Black.ttf"), Math.max(5, tableWidth * 0.016));
  const playbackRef = useRef<PoolPlayback | null>(null);
  const pocketTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackKey = useRef(0);
  const playbackStartFrame = useRef<number | null>(null);
  const playbackAnimationFrame = useRef<number | null>(null);
  const cueStrikeStartedAt = useRef(0);
  const gestureOrigin = useRef<{ x: number; y: number; pageX: number; pageY: number } | null>(null);
  const pendingLocalShot = useRef<PoolLastShot | null>(null);
  const playbackTracks = useMemo(() => playback ? buildPoolTracks(playback.frames) : [], [playback]);
  const cueAnimatedProps = useAnimatedProps(() => {
    const boundedPower = Math.max(0.12, Math.min(1, cueStrikePower.value));
    const pullbackDistance = Math.round(44 + boundedPower * 86);
    const progress = cueStrikeProgress.value;
    const gap = progress <= 0.65
      ? 20 + (pullbackDistance - 20) * (progress / 0.65)
      : pullbackDistance * (1 - (progress - 0.65) / 0.35);
    const dx = Math.cos(cueStrikeAngle.value);
    const dy = Math.sin(cueStrikeAngle.value);
    const cueX = cueStrikeX.value * 1_000;
    const cueY = cueStrikeY.value * 1_000;
    return {
      x1: cueX - dx * gap,
      y1: cueY - dy * gap,
      x2: cueX - dx * (gap + 250),
      y2: cueY - dy * (gap + 250),
      opacity: cueStrikeVisible.value,
    };
  });

  useEffect(() => {
    setCuePosition({ x: cue.x, y: cue.y });
    setPlacing(ballInHand);
    setPull(null);
  }, [ballInHand, cue.x, cue.y, state.round]);

  useEffect(() => {
    const previous = previousState.current;
    previousState.current = state;
    if (!state.lastShot || previous.lastActionAt === state.lastActionAt) {
      if (!playback) setVisualBalls(state.balls);
      return;
    }
    const local = pendingLocalShot.current;
    const isLocalEcho = local && sameShot(local, state.lastShot);
    pendingLocalShot.current = null;
    if (isLocalEcho) return;
    playShot(previous.balls, state.lastShot, state.balls);
  }, [state.lastActionAt]);

  useEffect(() => () => {
    cancelAnimation(animationProgress);
    cancelAnimation(cueStrikeProgress);
    if (playbackStartFrame.current !== null) cancelAnimationFrame(playbackStartFrame.current);
    if (playbackAnimationFrame.current !== null) cancelAnimationFrame(playbackAnimationFrame.current);
    if (pocketTimer.current !== null) clearTimeout(pocketTimer.current);
  }, [animationProgress, cueStrikeProgress]);

  const canPlay = state.status === "playing" && state.turnUserId === meId && !busy && !playback;
  const activeCue = ballInHand ? cuePosition : cue;
  const visualCue = visualBalls.find((ball) => ball.id === 0) ?? cue;
  const staticCue = ballInHand ? { ...visualCue, x: activeCue.x, y: activeCue.y, pocketed: false } : visualCue;
  const gesture = useMemo(() => pull ? poolShotFromPull(activeCue, pull) : null, [activeCue, pull]);
  const rawPoint = (e: GestureResponderEvent) => ({ x: e.nativeEvent.locationX / tableWidth, y: e.nativeEvent.locationY / tableWidth });
  const boundedPoint = (e: GestureResponderEvent) => ({
    x: clamp(e.nativeEvent.locationX / tableWidth, POOL_GEOMETRY.minX + POOL_GEOMETRY.ballRadius, POOL_GEOMETRY.maxX - POOL_GEOMETRY.ballRadius),
    y: clamp(e.nativeEvent.locationY / tableWidth, POOL_GEOMETRY.minY + POOL_GEOMETRY.ballRadius, POOL_GEOMETRY.maxY - POOL_GEOMETRY.ballRadius),
  });
  const nearCue = (e: GestureResponderEvent) => canPlay && (placing || Math.hypot(rawPoint(e).x - activeCue.x, rawPoint(e).y - activeCue.y) <= 0.07);
  const startGesture = (e: GestureResponderEvent) => {
    if (placing) { gestureOrigin.current = null; setCuePosition(boundedPoint(e)); return; }
    const next = rawPoint(e);
    gestureOrigin.current = { ...next, pageX: e.nativeEvent.pageX, pageY: e.nativeEvent.pageY };
    setPull(next);
  };
  const moveGesture = (e: GestureResponderEvent) => {
    if (placing) { setCuePosition(boundedPoint(e)); return; }
    const origin = gestureOrigin.current;
    if (origin) setPull(poolPullPoint(origin, e.nativeEvent.pageX - origin.pageX, e.nativeEvent.pageY - origin.pageY, tableWidth));
  };
  const finishGesture = () => {
    gestureOrigin.current = null;
    if (placing) {
      setPlacing(false);
      return;
    }
    if (!gesture) {
      setPull(null);
      return;
    }
    const shot: PoolLastShot = { shooterId: meId, angle: gesture.angle, power: gesture.power, pocketed: [], foul: false, ...(ballInHand ? { cueX: cuePosition.x, cueY: cuePosition.y } : {}) };
    pendingLocalShot.current = shot;
    setPull(null);
    primeCueStrike(activeCue, shot);
    const submission = run("game-move", { angle: shot.angle, power: shot.power, ...(ballInHand ? { cueX: cuePosition.x, cueY: cuePosition.y } : {}) });
    requestAnimationFrame(() => {
      const frames = tracePoolShot(state.balls, shot.angle, shot.power, ballInHand ? cuePosition : undefined);
      const finalBalls = frames.at(-1) ?? state.balls;
      const newlyPocketed = finalBalls.filter((ball) => ball.pocketed && !state.balls.find((before) => before.id === ball.id)?.pocketed).map((ball) => ball.id);
      playFrames(frames, finalBalls, newlyPocketed);
    });
    void submission.then((ok) => {
      if (!ok) {
        pendingLocalShot.current = null;
        stopAnimation(state.balls);
      }
    });
  };

  const playShot = (balls: PoolBall[], shot: PoolLastShot, finalBalls: PoolBall[]) => {
    const startingCue = shot.cueX != null && shot.cueY != null ? { x: shot.cueX, y: shot.cueY } : balls.find((ball) => ball.id === 0) ?? { x: 0.25, y: 0.25 };
    primeCueStrike(startingCue, shot);
    const frames = tracePoolShot(balls, shot.angle, shot.power, shot.cueX != null && shot.cueY != null ? { x: shot.cueX, y: shot.cueY } : undefined);
    playFrames(frames, finalBalls, shot.pocketed);
  };
  const primeCueStrike = (cuePoint: { x: number; y: number }, shot: Pick<PoolLastShot, "angle" | "power">) => {
    const timing = poolCueStrikeTiming(shot.power);
    cancelAnimation(cueStrikeProgress);
    cueStrikeX.value = cuePoint.x;
    cueStrikeY.value = cuePoint.y;
    cueStrikeAngle.value = shot.angle;
    cueStrikePower.value = shot.power;
    cueStrikeVisible.value = 1;
    cueStrikeProgress.value = 0;
    cueStrikeStartedAt.current = Date.now();
    cueStrikeProgress.value = withTiming(0.65, { duration: timing.pullbackMs, easing: Easing.out(Easing.cubic) });
  };
  const playFrames = (frames: PoolBall[][], finalBalls: PoolBall[], pocketed: number[]) => {
    if (frames.length < 2) {
      setVisualBalls(finalBalls);
      return;
    }
    cancelAnimation(animationProgress);
    if (pocketTimer.current !== null) clearTimeout(pocketTimer.current);
    animationProgress.value = 0;
    // Server state may already contain the result while the local animation is
    // preparing. Freeze every static glyph, including the cue ball, to frame
    // zero so no future position can leak into the pre-impact scene.
    setVisualBalls(frames[0]!);
    setPlaybackRunning(false);
    setPocketBurst(null);
    playbackKey.current += 1;
    const next = { key: playbackKey.current, frames, finalBalls, pocketed, duration: poolPlaybackDuration(frames.length) };
    playbackRef.current = next;
    setPlayback(next);
  };
  const stopAnimation = (balls: PoolBall[]) => {
    cancelAnimation(animationProgress);
    animationProgress.value = 0;
    if (pocketTimer.current !== null) clearTimeout(pocketTimer.current);
    pocketTimer.current = null;
    playbackRef.current = null;
    cueStrikeVisible.value = 0;
    setPlaybackRunning(false);
    setPocketBurst(null);
    setPlayback(null);
    setVisualBalls(balls);
  };

  const completePlayback = useCallback((key: number) => {
    const current = playbackRef.current;
    if (!current || current.key !== key) return;
    playbackRef.current = null;
    setVisualBalls(current.finalBalls);
    setPlaybackRunning(false);
    setPlayback(null);
  }, []);

  const beginPlayback = useCallback((key: number) => {
    if (playbackRef.current?.key !== key) return;
    animationProgress.value = 0;
    setPlaybackRunning(true);
  }, [animationProgress]);

  useEffect(() => {
    if (!playback) return;
    animationProgress.value = 0;
    playbackStartFrame.current = requestAnimationFrame(() => {
      playbackStartFrame.current = requestAnimationFrame(() => {
        playbackStartFrame.current = null;
        const timing = poolCueStrikeTiming(cueStrikePower.value);
        const remainingPullback = Math.max(0, timing.pullbackMs - (Date.now() - cueStrikeStartedAt.current));
        cueStrikeProgress.value = withSequence(
          withTiming(0.65, { duration: remainingPullback, easing: Easing.out(Easing.cubic) }),
          withTiming(1, { duration: timing.impactMs, easing: Easing.in(Easing.quad) }, (struck) => {
            if (!struck) return;
            runOnJS(beginPlayback)(playback.key);
          }),
        );
      });
    });
    return () => {
      cancelAnimation(animationProgress);
      if (playbackStartFrame.current !== null) cancelAnimationFrame(playbackStartFrame.current);
      playbackStartFrame.current = null;
      if (pocketTimer.current !== null) clearTimeout(pocketTimer.current);
      pocketTimer.current = null;
    };
  }, [animationProgress, beginPlayback, playback]);

  useEffect(() => {
    if (!playback || !playbackRunning) return;
    const pocketEvent = firstPocketEvent(playback.frames, playback.pocketed, playback.duration);
    if (pocketEvent) {
      pocketTimer.current = setTimeout(() => {
        setPocketBurst({ x: pocketEvent.pocket[0], y: pocketEvent.pocket[1], key: playback.key });
        pocketTimer.current = setTimeout(() => {
          setPocketBurst(null);
          pocketTimer.current = null;
        }, 420);
      }, pocketEvent.delay);
    }
    // The hidden Canvas has already mounted at progress zero. Reveal the same
    // first frame atomically with the static SVG layer, then start motion on
    // the following display frame so no final-state sample can flash through.
    playbackAnimationFrame.current = requestAnimationFrame(() => {
      playbackAnimationFrame.current = null;
      // Keep the cue touching the ball until the prepared Skia frame has owned
      // the table for a display frame. Hide it exactly when motion begins.
      cueStrikeVisible.value = 0;
      animationProgress.value = withTiming(1, {
        duration: Math.max(1, playback.duration),
        easing: Easing.linear,
      }, (finished) => {
        if (finished) runOnJS(completePlayback)(playback.key);
      });
    });
    return () => {
      if (playbackAnimationFrame.current !== null) cancelAnimationFrame(playbackAnimationFrame.current);
      playbackAnimationFrame.current = null;
      if (pocketTimer.current !== null) clearTimeout(pocketTimer.current);
      pocketTimer.current = null;
    };
  }, [animationProgress, completePlayback, playback, playbackRunning]);

  const aimLength = gesture ? 0.2 + gesture.power * 0.22 : 0;
  return <View style={styles.root}>
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={language === "ru" ? "Бильярдный стол. Потяните биток назад и отпустите" : "Pool table. Pull the cue ball back and release"}
      onStartShouldSetResponder={nearCue}
      onMoveShouldSetResponder={nearCue}
      onResponderGrant={startGesture}
      onResponderMove={moveGesture}
      onResponderRelease={finishGesture}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={() => {
        gestureOrigin.current = null;
        setPull(null);
      }}
      style={[styles.tableWrap, { width: tableWidth, height: tableWidth / 2 }]}
    >
      <Svg width="100%" height="100%" viewBox="0 0 1000 500">
        <SvgRect x="0" y="0" width="1000" height="500" rx="42" fill="#4A2815" />
        <SvgRect x="28" y="28" width="944" height="444" rx="30" fill="#855229" />
        <SvgRect x="55" y="55" width="890" height="390" rx="18" fill="#257A55" stroke="#173F31" strokeWidth="4" />
        {POCKETS.map(([x, y], index) => <SvgCircle key={index} cx={x * 1000} cy={y * 1000} r={POOL_GEOMETRY.pocketRadius * 1000} fill="#090B0A" stroke="#5B341C" strokeWidth="8" />)}
        {gesture ? <>
          <SvgLine x1={activeCue.x * 1000} y1={activeCue.y * 1000} x2={(activeCue.x + Math.cos(gesture.angle) * aimLength) * 1000} y2={(activeCue.y + Math.sin(gesture.angle) * aimLength) * 1000} stroke="#FFF9DB" strokeWidth="5" strokeDasharray="16 12" strokeLinecap="round" />
          <SvgLine x1={activeCue.x * 1000} y1={activeCue.y * 1000} x2={(pull?.x ?? activeCue.x) * 1000} y2={(pull?.y ?? activeCue.y) * 1000} stroke="#D7FF29" strokeWidth="9" strokeLinecap="round" opacity={0.78} />
        </> : null}
        <AnimatedCueLine animatedProps={cueAnimatedProps} stroke="#D7B37A" strokeWidth="12" strokeLinecap="round" />
        {!playbackRunning ? visualBalls.filter((ball) => !ball.pocketed && ball.id !== 0).map((ball) => <PoolBallGlyph key={ball.id} ball={ball} />) : null}
        {!playbackRunning && (ballInHand || !staticCue.pocketed) ? <PoolBallGlyph ball={{ ...staticCue, pocketed: false }} /> : null}
        {pocketBurst ? <><SvgCircle key={pocketBurst.key} cx={pocketBurst.x * 1000} cy={pocketBurst.y * 1000} r="48" fill="none" stroke="#D7FF29" strokeWidth="8" opacity="0.9" /><SvgCircle cx={pocketBurst.x * 1000} cy={pocketBurst.y * 1000} r="62" fill="none" stroke="#FFF9DB" strokeWidth="4" opacity="0.55" /></> : null}
      </Svg>
      <Canvas androidWarmup pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: playbackRunning ? 1 : 0 }]}>
        {playbackTracks.map((track) => <AnimatedSkiaPoolBall key={track.ball.id} track={track} progress={animationProgress} tableWidth={tableWidth} font={ballFont} />)}
      </Canvas>
    </View>
    {canPlay ? <Text maxFontSizeMultiplier={1.2} style={[styles.hint, { color: palette.secondaryText }]}>{placing ? (language === "ru" ? "Перетащите биток на свободное место" : "Drag the cue ball to an open spot") : (language === "ru" ? "Потяните биток назад и отпустите" : "Pull the cue ball back and release")}</Text> : null}
    {state.lastShot?.foul ? <Text maxFontSizeMultiplier={1.2} style={[styles.foul, { color: palette.danger }]}>{language === "ru" ? "Фол · соперник ставит биток" : "Foul · ball in hand for the other player"}</Text> : null}
  </View>;
});

const styles = StyleSheet.create({
  root: { gap: 10 },
  tableWrap: { alignSelf: "center", borderRadius: 17, overflow: "hidden", backgroundColor: "#4A2815" },
  hint: { minHeight: 18, paddingHorizontal: 8, fontSize: 12, lineHeight: 17, fontWeight: "700", textAlign: "center" },
  foul: { fontSize: 12, lineHeight: 17, fontWeight: "800", textAlign: "center" },
});
