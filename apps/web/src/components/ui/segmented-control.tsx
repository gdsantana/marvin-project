"use client";

import { Tabs } from "@base-ui/react/tabs";
import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "./button";

type Option<T extends string> = {
  value: T;
  label: string;
  accessibleLabel?: string;
  count?: number;
  destructive?: boolean;
};

type Props<T extends string> = {
  label: string;
  className?: string;
  items: readonly [Option<T>, Option<T>, ...Option<T>[]];
  disabled?: boolean;
  busy?: boolean;
} & ({ tabs: true; value: string; onChange?: never } | { tabs?: false; value: NoInfer<T>; onChange: (value: T) => void });

export function SegmentedControl<T extends string>({
  label, items, value, onChange, tabs, disabled, busy, className,
}: Props<T>) {
  const marker = useRef<HTMLSpanElement>(null);
  const index = items.findIndex(item => item.value === value);

  useLayoutEffect(() => {
    const indicator = marker.current;
    const list = indicator?.parentElement;
    if (!indicator || !list) return;
    if (index < 0) {
      indicator.hidden = true;
      return;
    }
    // Observe all options because a preceding label or counter can move the selection.
    const buttons = list.querySelectorAll<HTMLButtonElement>("button");
    const active = buttons[index];
    const measure = () => {
      indicator.style.width = active.offsetWidth + "px";
      indicator.style.translate = active.offsetLeft + "px";
      indicator.hidden = false;
    };
    measure();
    const observer = new ResizeObserver(measure);
    buttons.forEach(button => observer.observe(button));
    return () => observer.disconnect();
  }, [index, items.length]);

  const style = cn("relative isolate inline-flex min-w-0 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-width:none] rounded-lg bg-muted px-0.5", className);
  const children = <>
    <span ref={marker} hidden aria-hidden="true"
      className="pointer-events-none absolute inset-y-0.5 left-0 rounded-md bg-background motion-safe:transition-[translate,width] motion-safe:duration-200 motion-safe:ease-out" />
    {items.map(item => {
      const content = <>{item.label}{item.count !== undefined &&
        <span className="font-mono text-[10px] tabular-nums text-muted-foreground max-[379px]:hidden">{item.count}</span>}</>;
      const props = {
        disabled,
        "aria-label": item.accessibleLabel,
        className: cn("relative min-w-max flex-auto gap-1 text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:ring-inset max-[409px]:px-1",
          item.value === value && (item.destructive ? "text-destructive" : "text-foreground")),
      };
      return tabs
        ? <Tabs.Tab key={item.value} value={item.value} {...props}
            className={buttonVariants({ variant: "ghost", className: props.className })}>{content}</Tabs.Tab>
        : <Button key={item.value} type="button" variant="ghost" {...props} aria-pressed={item.value === value}
            aria-disabled={busy || undefined} onClick={() => {
              if (!busy && item.value !== value) onChange(item.value);
            }}>{content}</Button>;
    })}
  </>;
  return tabs
    ? <Tabs.List className={style} aria-label={label}>{children}</Tabs.List>
    : <div role="group" className={style} aria-label={label} aria-busy={busy}>{children}</div>;
}
