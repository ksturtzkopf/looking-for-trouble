type QueueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createParticipantQueue<T extends { event_id: string }>(
  namespace: string,
  getStorage: () => QueueStorage,
  isEntry: (value: unknown) => value is T,
) {
  const pendingMemory = new Map<string, string>();
  const keyFor = (participantId: string) => `${namespace}:${encodeURIComponent(participantId)}`;

  function readRaw(key: string): string | null {
    if (pendingMemory.has(key)) return pendingMemory.get(key)!;
    try {
      return getStorage().getItem(key);
    } catch {
      return null;
    }
  }

  function writeRaw(key: string, value: string): void {
    try {
      getStorage().setItem(key, value);
      pendingMemory.delete(key);
    } catch {
      pendingMemory.set(key, value);
    }
  }

  function entries(participantId: string): T[] {
    const key = keyFor(participantId);
    const raw = readRaw(key);
    if (raw === null) return [];
    try {
      const value: unknown = JSON.parse(raw);
      if (Array.isArray(value)) {
        const valid = value.filter(isEntry);
        if (valid.length !== value.length) {
          writeRaw(`${key}:unreadable`, raw);
          writeRaw(key, JSON.stringify(valid));
        }
        return valid;
      }
    } catch {
    }
    writeRaw(`${key}:unreadable`, raw);
    writeRaw(key, "[]");
    return [];
  }

  return {
    entries,
    push(participantId: string, entry: T) {
      writeRaw(keyFor(participantId), JSON.stringify([...entries(participantId), entry]));
    },
    remove(participantId: string, eventId: string) {
      writeRaw(keyFor(participantId), JSON.stringify(
        entries(participantId).filter((entry) => entry.event_id !== eventId),
      ));
    },
    quarantineLegacy(legacyKey: string) {
      const raw = readRaw(legacyKey);
      if (raw === null) return;
      writeRaw(`${namespace}:unscoped`, raw);
      try {
        getStorage().removeItem(legacyKey);
      } catch {
      }
    },
  };
}
