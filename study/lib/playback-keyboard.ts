export function isSpacebar(event: Pick<KeyboardEvent, "code" | "key">) {
  return event.code === "Space" || event.key === " ";
}

export function canUsePlaybackShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return false;
  }
  return !event.composedPath().some((target) =>
    target instanceof Element && target.matches(
      "input,textarea,select,button,a[href],[contenteditable]:not([contenteditable='false']),[role='slider'],[role='button'],[role='textbox'],[role='dialog']",
    ),
  );
}
