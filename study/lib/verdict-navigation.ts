export async function persistBeforeNavigation(
  persist: () => Promise<unknown>,
  navigate: () => void,
  minimumDelayMs = 0,
): Promise<boolean> {
  try {
    const save = persist();
    if (minimumDelayMs > 0) {
      await Promise.all([
        save,
        new Promise((resolve) => setTimeout(resolve, minimumDelayMs)),
      ]);
    } else {
      await save;
    }
  } catch {
    return false;
  }
  navigate();
  return true;
}
