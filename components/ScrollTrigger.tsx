"use client";

import React, { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

/**
 * Scroll-driven events/visibility for Three.js nodes.
 *
 * How it works (same model as ScrollMotion):
 * - `scrollProgress` is a mutable ref whose `current` value is page scroll
 *   progress from 0 (top) to 1 (bottom). <ScrollListener /> writes this ref.
 * - `from`/`to` use percentages 0-100 to match ScrollMotion keyframes.
 * - On every R3F frame, the current progress is sampled (clamped to 0-100 to
 *   ignore overscroll bounce).
 *
 * Three APIs:
 * - `useScrollRange` (hook) for discrete events (play animation, trigger
 *   logic). Call it in a component body. It detects range enter/leave,
 *   including fast scroll jumps over a range.
 * - `ScrollRange` (component) is the JSX wrapper around `useScrollRange`.
 *   Renders nothing, so it can be placed anywhere inside <Canvas>.
 * - `ScrollVisible` for declarative show/hide. It samples visibility every
 *   frame, so it can't miss.
 *
 * Use ScrollMotion for continuous position/rotation; use this for events.
 */

type ScrollProgressRef = React.MutableRefObject<number>;

type ScrollRangeOptions = {
  /** Start percentage (0-100), inclusive. */
  from: number;
  /** End percentage (0-100), inclusive. Omit to stay active after `from`. */
  to?: number;
  /** Fires when scroll progress enters the range. */
  onEnter?: () => void;
  /** Fires when scroll progress leaves the range. */
  onLeave?: () => void;
  /** Fire `onEnter` only the first time the range is entered. */
  once?: boolean;
};

/**
 * Runs scroll-position callbacks inside the R3F render loop.
 * Must be used inside a <Canvas>.
 *
 * `scrollProgress` is the same 0-1 ref written by <ScrollListener />.
 * `from`/`to` use percentages (0-100) to match ScrollMotion keyframes.
 */
export function useScrollRange(
  scrollProgress: ScrollProgressRef,
  { from, to = Number.POSITIVE_INFINITY, onEnter, onLeave, once }: ScrollRangeOptions,
) {
  const active = useRef(false);
  const firedOnce = useRef(false);
  const prev = useRef<number | null>(null);

  useFrame(() => {
    if (once && firedOnce.current) return;

    // Clamp to 0-100 so overscroll bounce doesn't flip triggers.
    const progress = THREE.MathUtils.clamp(scrollProgress.current * 100, 0, 100);
    const last = prev.current;
    prev.current = progress;

    const inside = progress >= from && progress <= to;
    const jumpedOver =
      last !== null && ((last < from && progress > to) || (last > to && progress < from));

    if (!active.current && (inside || jumpedOver)) {
      active.current = true;
      firedOnce.current = true;
      onEnter?.();
      if (jumpedOver) {
        // The range was crossed in a single scroll jump, so it never became
        // "inside". Fire leave too instead of missing the event entirely.
        active.current = false;
        onLeave?.();
      }
      return;
    }

    if (active.current && !inside) {
      active.current = false;
      onLeave?.();
    }
  });

  return active;
}

/**
 * JSX wrapper around `useScrollRange`. Renders nothing.
 *
 * Must be used inside a <Canvas>. Useful when you want scroll events declared
 * next to the model instead of calling the hook inside it.
 *
 * @example
 * <ScrollRange
 *   scrollProgress={scrollProgress}
 *   from={45}
 *   onEnter={() => actions["TypeAction"]?.play()}
 * />
 */
export function ScrollRange({
  scrollProgress,
  ...options
}: { scrollProgress: ScrollProgressRef } & ScrollRangeOptions) {
  useScrollRange(scrollProgress, options);
  return null;
}

/**
 * Declaratively show/hide 3D children based on scroll position.
 * Children stay mounted; only the group's visibility toggles.
 */
export function ScrollVisible({
  scrollProgress,
  from,
  to = Number.POSITIVE_INFINITY,
  children,
}: {
  scrollProgress: ScrollProgressRef;
  from: number;
  to?: number;
  children: React.ReactNode;
}) {
  const group = useRef<THREE.Group>(null);

  useFrame(() => {
    if (!group.current) return;
    const progress = THREE.MathUtils.clamp(scrollProgress.current * 100, 0, 100);
    group.current.visible = progress >= from && progress <= to;
  });

  return <group ref={group}>{children}</group>;
}
