import { useState } from 'react';
import type { FolderEntry } from '@family-hub/shared';

export type SortKey = 'name' | 'size' | 'modified';

export interface SortOrder {
  key: SortKey;
  direction: 'asc' | 'desc';
}

// The direction used when a column is first chosen: names from A, but the
// biggest and the newest first. Choosing it again turns it around.
const FIRST_DIRECTION: Record<SortKey, SortOrder['direction']> = {
  name: 'asc',
  size: 'desc',
  modified: 'desc',
};

const DEFAULT_ORDER: SortOrder = { key: 'name', direction: 'asc' };

// Compares numbers inside names as numbers, so `IMG_2` comes before `IMG_10`,
// and puts accented letters next to their plain ones, by the device's language.
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function compareNames(a: FolderEntry, b: FolderEntry): number {
  // The second part keeps names such as `a` and `A` in a fixed order.
  return (
    collator.compare(a.name, b.name) ||
    Number(a.name > b.name) - Number(a.name < b.name)
  );
}

/** A sorted copy. Folders always come first. */
export function sortEntries(
  entries: FolderEntry[],
  { key, direction }: SortOrder,
): FolderEntry[] {
  const sign = direction === 'asc' ? 1 : -1;

  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (key === 'name') return sign * compareNames(a, b);

    const difference =
      key === 'size'
        ? (a.size ?? 0) - (b.size ?? 0)
        : Date.parse(a.modified) - Date.parse(b.modified);
    // Equal ones, such as all folders by size, are in name order.
    return sign * difference || compareNames(a, b);
  });
}

const STORAGE_KEY = 'family-hub.sort';

/** The chosen order, remembered on this device. */
export function useSortOrder() {
  const [order, setOrder] = useState(readOrder);

  function sortBy(key: SortKey) {
    const next: SortOrder =
      order.key === key
        ? { key, direction: order.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: FIRST_DIRECTION[key] };
    setOrder(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage can be full or turned off. The choice then lasts until reload.
    }
  }

  return { order, sortBy };
}

function readOrder(): SortOrder {
  try {
    const stored = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null',
    ) as Partial<SortOrder> | null;
    const { key, direction } = stored ?? {};
    if (
      key &&
      Object.hasOwn(FIRST_DIRECTION, key) &&
      (direction === 'asc' || direction === 'desc')
    ) {
      return { key, direction };
    }
  } catch {
    // Not readable. Use the default.
  }
  return DEFAULT_ORDER;
}
