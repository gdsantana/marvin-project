import { useState, type MouseEvent, type PointerEvent } from "react";

export const chartOpacityTransition = "motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-[ease]";

export function chartTextOpacity(dimmed: boolean) {
  return `${chartOpacityTransition} ${dimmed ? "opacity-45" : "opacity-100"}`;
}

export function useChartHighlight() {
  const [active, setActive] = useState<number | null>(null);
  return {
    setActive,
    isDimmed: (index: number) => active !== null && active !== index,
  };
}

export const chartPointerOnly = {
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => event.preventDefault(),
  onClickCapture: (event: MouseEvent<HTMLDivElement>) => event.stopPropagation(),
};
