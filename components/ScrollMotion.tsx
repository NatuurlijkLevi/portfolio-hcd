"use client";

import React, { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { degreeArraytoEuler } from "./degreeToRadianTools";

/**
 * Scroll-driven motion for a Three.js group.
 *
 * How it works (same model as ScrollTrigger):
 * - `scrollProgress` is a mutable ref whose `current` value is page scroll
 *   progress from 0 (top) to 1 (bottom). <ScrollListener /> writes this ref.
 * - Keyframe percentages use 0-100 to match the scroll range as percentages.
 * - On every R3F frame, the current progress is sampled, the matching keyframe
 *   pose is computed, and the group is moved toward that pose.
 * - Movement is damped (smoothed) so fast scroll jumps settle naturally instead
 *   of snapping. The first frame snaps directly to the sampled pose so a
 *   mid-page refresh does not "fly in" from the origin.
 *
 * This component only handles continuous motion (position/rotation). For
 * discrete events (show/hide, play animation, etc.) use ScrollTrigger.
 */

type Vec3 = { x: number; y: number; z: number };
type Vec3Input = Vec3 | [number, number, number] | undefined;

/**
 * A scroll keyframe.
 *
 * Tuple form: [percentage, rotationDegrees?, position?]
 * Object form: { percentage, rotation?, position? }
 *
 * - `percentage` is 0-100 (0 = page top, 100 = page bottom).
 * - `rotation` is Euler rotation in degrees, as {x,y,z} or [x,y,z].
 * - `position` is world/local position as {x,y,z} or [x,y,z].
 *
 * @example
 * [
 *   [0, [0, 0, 0], [0, 0, 0]],
 *   [50, [90, 0, 0], [5, 1, -5]],
 *   [100, [90, 0, 0], [0, 0, -10]],
 * ]
 */
export type ScrollKeyframe =
  | [percentage: number, rotation?: Vec3Input, position?: Vec3Input]
  | {
      percentage: number;
      rotation?: Vec3Input;
      position?: Vec3Input;
    };

type NormalizedKeyframe = {
  /** Progress in 0-1 (converted from percentage). */
  progress: number;
  rotation: Vec3;
  position: Vec3;
};

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

function toVec3(value: Vec3Input): Vec3 {
  if (!value) return { ...ZERO };
  if (Array.isArray(value)) {
    return { x: value[0] ?? 0, y: value[1] ?? 0, z: value[2] ?? 0 };
  }
  return { x: value.x ?? 0, y: value.y ?? 0, z: value.z ?? 0 };
}

function normalizeKeyframes(keyframes: ScrollKeyframe[]): NormalizedKeyframe[] {
  // Keyframe percentages use 0-100, but scroll progress is stored as 0-1.
  return keyframes
    .map((keyframe): NormalizedKeyframe => {
      if (Array.isArray(keyframe)) {
        return {
          progress: keyframe[0] / 100,
          rotation: toVec3(keyframe[1]),
          position: toVec3(keyframe[2]),
        };
      }
      return {
        progress: keyframe.percentage / 100,
        rotation: toVec3(keyframe.rotation),
        position: toVec3(keyframe.position),
      };
    })
    .sort((a, b) => a.progress - b.progress);
}

function lerpVec3(from: Vec3, to: Vec3, t: number): Vec3 {
  return {
    x: THREE.MathUtils.lerp(from.x, to.x, t),
    y: THREE.MathUtils.lerp(from.y, to.y, t),
    z: THREE.MathUtils.lerp(from.z, to.z, t),
  };
}

function sampleKeyframes(
  keyframes: NormalizedKeyframe[],
  progress: number,
): { rotation: Vec3; position: Vec3 } {
  const first = keyframes[0];
  if (!first) return { rotation: { ...ZERO }, position: { ...ZERO } };

  // Clamp behavior: before first / after last keyframe, hold that keyframe.
  // This also makes overscroll bounce safe.
  if (progress <= first.progress) {
    return { rotation: { ...first.rotation }, position: { ...first.position } };
  }

  for (let i = 0; i < keyframes.length - 1; i++) {
    const from = keyframes[i];
    const to = keyframes[i + 1];
    if (progress > to.progress) continue;

    const span = to.progress - from.progress;
    const t =
      span === 0
        ? 1
        : THREE.MathUtils.clamp((progress - from.progress) / span, 0, 1);
    return {
      rotation: lerpVec3(from.rotation, to.rotation, t),
      position: lerpVec3(from.position, to.position, t),
    };
  }

  const last = keyframes[keyframes.length - 1];
  return { rotation: { ...last.rotation }, position: { ...last.position } };
}

export default function ScrollMotion({
  children,
  scrollProgress,
  percentageFrom = 0,
  percentageTo = 100,
  targetRotation = ZERO,
  targetPosition = ZERO,
  keyframes,
  smoothing = 4,
}: {
  children: React.ReactNode;
  /** Ref written by <ScrollListener /> (value 0-1). */
  scrollProgress?: React.MutableRefObject<number>;
  /** Legacy two-keyframe start percentage (0-100). Prefer `keyframes`. */
  percentageFrom?: number;
  /** Legacy two-keyframe end percentage (0-100). Prefer `keyframes`. */
  percentageTo?: number;
  /** Legacy two-keyframe target rotation in degrees. */
  targetRotation?: Vec3;
  /** Legacy two-keyframe target position. */
  targetPosition?: Vec3;
  /** Scroll keyframes. Percentages are 0-100. */
  keyframes?: ScrollKeyframe[];
  /** Damping strength. Higher = snappier, lower = floatier. */
  smoothing?: number;
}) {
  const group = useRef<THREE.Group>(null);
  const fallbackProgress = useRef(0);
  const progressRef = scrollProgress ?? fallbackProgress;
  const initialized = useRef(false);

  // Without explicit keyframes, the legacy props describe a two-keyframe track:
  // zero pose at `percentageFrom`, target pose at `percentageTo`.
  const frames = useMemo(
    () =>
      normalizeKeyframes(
        keyframes ?? [
          [percentageFrom, ZERO, ZERO],
          [percentageTo, targetRotation, targetPosition],
        ],
      ),
    [keyframes, percentageFrom, percentageTo, targetRotation, targetPosition],
  );

  useFrame((_, delta) => {
    if (!group.current) return;

    // Clamp to keep overscroll bounce (values outside 0-1) from drifting.
    const progress = THREE.MathUtils.clamp(progressRef.current, 0, 1);
    const { rotation, position } = sampleKeyframes(frames, progress);
    const targetRotationRad = degreeArraytoEuler(rotation);

    // First frame snaps to the current scroll pose, so a mid-page refresh/load
    // doesn't animate in from the origin.
    if (!initialized.current) {
      group.current.rotation.set(
        targetRotationRad.x,
        targetRotationRad.y,
        targetRotationRad.z,
      );
      group.current.position.set(position.x, position.y, position.z);
      initialized.current = true;
      return;
    }

    // After that, damp toward the sampled target for smooth scroll motion.
    group.current.rotation.x = THREE.MathUtils.damp(
      group.current.rotation.x,
      targetRotationRad.x,
      smoothing,
      delta,
    );
    group.current.rotation.y = THREE.MathUtils.damp(
      group.current.rotation.y,
      targetRotationRad.y,
      smoothing,
      delta,
    );
    group.current.rotation.z = THREE.MathUtils.damp(
      group.current.rotation.z,
      targetRotationRad.z,
      smoothing,
      delta,
    );
    group.current.position.x = THREE.MathUtils.damp(
      group.current.position.x,
      position.x,
      smoothing,
      delta,
    );
    group.current.position.y = THREE.MathUtils.damp(
      group.current.position.y,
      position.y,
      smoothing,
      delta,
    );
    group.current.position.z = THREE.MathUtils.damp(
      group.current.position.z,
      position.z,
      smoothing,
      delta,
    );
  });

  return <group ref={group}>{children}</group>;
}
