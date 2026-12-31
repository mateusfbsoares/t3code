const STORAGE_KEY = "t3code:desktop-thread-navigation:v1";
const ENTRY_LIMIT = 15;

interface SavedNavigation {
  readonly paths: string[];
  readonly index: number;
}

function isThreadPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    /^(?:\/[^/?#]+\/[^/?#]+|\/linked\/[^/?#]+\/[^/?#]+\/[^/?#]+)\/?$/.test(path) &&
    !/^\/(?:settings|projects)\//.test(path)
  );
}

function readSavedNavigation(): SavedNavigation | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (
      Array.isArray(saved?.paths) &&
      saved.paths.length <= ENTRY_LIMIT &&
      saved.paths.every(isThreadPath) &&
      Number.isInteger(saved.index) &&
      saved.index >= 0 &&
      saved.index < saved.paths.length
    ) {
      return { paths: saved.paths, index: saved.index };
    }
  } catch {
    // Storage may be unavailable or contain an invalid record.
  }
  return null;
}

function saveNavigation(): void {
  const current = window.navigation.currentEntry;
  if (!current) return;

  const paths: string[] = [];
  let index = -1;
  for (const entry of window.navigation.entries()) {
    // Only keep main-window thread paths. Search parameters and citation anchors are transient.
    const path = entry.url?.split("#", 3)[1]?.split("?", 1)[0];
    if (isThreadPath(path) && paths.at(-1) !== path) paths.push(path);
    if (entry.index <= current.index) index = paths.length - 1;
  }
  if (index < 0) return;

  const start = Math.max(
    0,
    Math.min(index - Math.floor(ENTRY_LIMIT / 2), paths.length - ENTRY_LIMIT),
  );
  const saved: SavedNavigation = {
    paths: paths.slice(start, start + ENTRY_LIMIT),
    index: index - start,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Navigation still works when storage is unavailable.
  }
}

/** Seed native entries before TanStack Router reads the desktop URL and history index. */
export async function startDesktopNavigationPersistence(): Promise<void> {
  const navigation = window.navigation;
  if (
    !navigation ||
    window.location.pathname !== "/" ||
    window.location.search ||
    /^#\/threads\//.test(window.location.hash)
  ) {
    return;
  }

  const initialEntry = navigation.currentEntry;
  if (initialEntry && !window.location.hash && navigation.entries().length === 1) {
    const saved = readSavedNavigation();
    if (saved) {
      try {
        saved.paths.forEach((path, index) => {
          const key = `restored-${initialEntry.key}-${index}`;
          const state = { __TSR_index: index, __TSR_key: key, key };
          if (index === 0) window.history.replaceState(state, "", `#${path}`);
          else window.history.pushState(state, "", `#${path}`);
        });
        const destination = navigation.entries()[saved.index];
        if (destination && destination.key !== navigation.currentEntry?.key) {
          const { committed, finished } = navigation.traverseTo(destination.key);
          await Promise.all([committed, finished]);
        }
      } catch {
        // A failed restore leaves the native history available.
      }
    }
  }
  navigation.addEventListener("currententrychange", saveNavigation);
}
