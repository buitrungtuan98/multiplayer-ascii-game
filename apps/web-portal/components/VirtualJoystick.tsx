"use client";

// Analog-feel virtual joystick (ROADMAP 4B-4). Fixed to a viewport corner (thumb
// zone), captures ONE pointer so a second finger on an action button works
// independently, and reports quantized {x,y,phase} changes through onChange. The
// knob follows the raw clamped offset (feels analog) while the emitted values are
// quantized by the SDK's JoystickQuantizer.

import React, { useCallback, useRef, useState } from "react";
import { JoystickQuantizer, type JoystickEvent, type TouchControls } from "@ascii-game/game-client-sdk";

const BASE_PX = 128;
const KNOB_PX = 56;
const RADIUS = (BASE_PX - KNOB_PX) / 2;

export function VirtualJoystick({
  mode,
  side = "left",
  onChange,
}: {
  mode: NonNullable<TouchControls["joystick"]>["mode"];
  side?: "left" | "right" | "center";
  onChange: (ev: JoystickEvent) => void;
}) {
  const quantizer = useRef(new JoystickQuantizer({ mode }));
  const pointerId = useRef<number | null>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [isTracking, setIsTracking] = useState(false);

  const down = useCallback((e: React.PointerEvent) => {
    if (pointerId.current !== null) return; // already tracking one finger
    e.preventDefault();
    setIsTracking(true);
    pointerId.current = e.pointerId;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    quantizer.current.reset();
    const q = quantizer.current.feed(0, 0) ?? { x: 0, y: 0 };
    onChange({ ...q, phase: "start" });
  }, [onChange]);

  const move = useCallback((e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current || !baseRef.current) return;
    e.preventDefault();
    const rect = baseRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > RADIUS) { dx = (dx / dist) * RADIUS; dy = (dy / dist) * RADIUS; }
    setKnob({ x: dx, y: dy });
    const changed = quantizer.current.feed((dx / RADIUS) * 1000, (dy / RADIUS) * 1000);
    if (changed) onChange({ ...changed, phase: "move" });
  }, [onChange]);

  const up = useCallback((e: React.PointerEvent) => {
    if (e.pointerId !== pointerId.current) return;
    e.preventDefault();
    pointerId.current = null;
    setIsTracking(false);
    setKnob({ x: 0, y: 0 });
    quantizer.current.reset();
    onChange({ x: 0, y: 0, phase: "end" });
  }, [onChange]);

  return (
    <div
      ref={baseRef}
      data-testid="joystick-base"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        bottom: "max(16px, env(safe-area-inset-bottom))",
        ...(side === "center"
          ? { left: "50%", transform: "translateX(-50%)" }
          : { [side]: "16px" }),
        width: BASE_PX,
        height: BASE_PX,
        borderRadius: "50%",
        border: "2px solid #33FF33",
        background: "rgba(0,20,0,0.35)",
        opacity: isTracking ? 0.9 : 0.4,
        transition: "opacity 0.2s ease",
        touchAction: "none",
        zIndex: 30,
      }}
    >
      <div
        data-testid="joystick-knob"
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: KNOB_PX,
          height: KNOB_PX,
          marginLeft: -KNOB_PX / 2,
          marginTop: -KNOB_PX / 2,
          transform: `translate(${knob.x}px, ${knob.y}px)`,
          borderRadius: "50%",
          background: "#33FF33",
          boxShadow: "0 0 12px rgba(51,255,51,0.6)",
        }}
      />
    </div>
  );
}
