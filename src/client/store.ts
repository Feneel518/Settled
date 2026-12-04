// Browser storage can be missing or blocked, so every access is guarded.
function area(session: boolean): Storage {
  return session ? sessionStorage : localStorage;
}

export const store = {
  read<T>(key: string, fallback: T, session = false): T {
    try {
      const raw = area(session).getItem(key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  write(key: string, value: unknown, session = false): void {
    try {
      area(session).setItem(key, JSON.stringify(value));
    } catch {
      /* the game still works without saving */
    }
  },
  remove(key: string, session = false): void {
    try {
      area(session).removeItem(key);
    } catch {
      /* nothing to remove */
    }
  },
};
