export type CategoryDisplayItem<T> =
  | { isGroup: true;  groupName: string; isExpanded: boolean; totalCount: number }
  | { isGroup: false; data: T };

export function getGroupName(name: string): string | null {
  return name.match(/^┃([^┃]+)┃/)?.[1] ?? null;
}

export function stripGroupPrefix(name: string): string {
  return name.replace(/^┃[^┃]+┃\s*/, '');
}

export function buildCategoryDisplayItems<T extends { name: string; quantity?: number }>(
  categories: T[],
  expandedGroups: Set<string>
): CategoryDisplayItem<T>[] {
  const groupCount = new Map<string, number>();
  for (const c of categories) {
    const g = getGroupName(c.name);
    if (g) groupCount.set(g, (groupCount.get(g) ?? 0) + (c.quantity ?? 0));
  }

  const items: CategoryDisplayItem<T>[] = [];
  const groupsAdded = new Set<string>();

  for (const c of categories) {
    const g = getGroupName(c.name);
    if (g) {
      if (!groupsAdded.has(g)) {
        groupsAdded.add(g);
        items.push({ isGroup: true, groupName: g, isExpanded: expandedGroups.has(g), totalCount: groupCount.get(g)! });
      }
      if (expandedGroups.has(g)) items.push({ isGroup: false, data: c });
    } else {
      items.push({ isGroup: false, data: c });
    }
  }
  return items;
}
