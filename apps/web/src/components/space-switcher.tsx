"use client";

import type { Space } from "@finance/contracts";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { spaceLabel, switchSpace } from "./active-space";

export function SpaceSwitcher({ id, spaces, current }: { id: string; spaces: readonly Space[]; current: Space }) {
  return <div className="grid min-w-0 gap-1">
    <label htmlFor={id} className="text-xs text-muted-foreground">Espaço financeiro</label>
    <NativeSelect id={id} className="w-full" value={current.id} onChange={event => switchSpace(event.target.value)}>
      {spaces.map(space => <NativeSelectOption key={space.id} value={space.id}>{spaceLabel(space)}</NativeSelectOption>)}
    </NativeSelect>
    {current.role === "viewer" && <p className="text-xs text-muted-foreground">Somente leitura</p>}
  </div>;
}
