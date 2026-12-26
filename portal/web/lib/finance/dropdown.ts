export type DropdownOption<T extends string = string> = { value: T; label: string; disabled?: boolean };

export function dropdownOptions<T extends string>(options: readonly DropdownOption<T>[], query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return options.filter(option => words.every(word => option.label.toLocaleLowerCase().includes(word)));
}

export function nextOption<T extends string>(options: readonly DropdownOption<T>[], current: number, direction: 1 | -1) {
  for (let offset = 1; offset <= options.length; offset++) {
    const index = (current + direction * offset + options.length * 2) % options.length;
    if (!options[index].disabled) return index;
  }
  return -1;
}

export function dropdownPlacement(rect: { left: number; top: number; bottom: number; width: number },
  viewport: { width: number; height: number; left?: number; top?: number }, desiredHeight: number) {
  const inset = 8, gap = 6, leftEdge = (viewport.left ?? 0) + inset, topEdge = (viewport.top ?? 0) + inset;
  const rightEdge = (viewport.left ?? 0) + viewport.width - inset, bottomEdge = (viewport.top ?? 0) + viewport.height - inset;
  const width = Math.min(Math.max(0, rightEdge - leftEdge), Math.max(180, Math.min(320, rect.width)));
  const below = Math.max(0, bottomEdge - rect.bottom - gap), above = Math.max(0, rect.top - topEdge - gap);
  const flip = below < Math.min(desiredHeight, 180) && above > below;
  const maxHeight = Math.min(320, flip ? above : below, desiredHeight);
  return { left: Math.min(Math.max(leftEdge, rect.left), rightEdge - width),
    top: flip ? Math.max(topEdge, rect.top - gap - maxHeight) : Math.min(bottomEdge - maxHeight, rect.bottom + gap),
    width, maxHeight };
}
