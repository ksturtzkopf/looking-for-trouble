const ADJECTIVES = [
  "quiet", "amber", "cobalt", "slate", "river", "ember", "dawn", "pine",
  "lumen", "cinder", "misty", "bold", "swift", "mellow", "keen", "wry",
  "vivid", "dusky", "brisk", "sly", "calm", "lucid", "rustic", "polar",
];

const ANIMALS = [
  "fox", "owl", "lynx", "koi", "moth", "fern", "shrew", "vole", "jay",
  "wren", "otter", "heron", "ibis", "newt", "stoat", "raven", "crane",
  "tern", "pika", "mole", "hare", "finch", "swan", "kestrel",
];

export const HANDLE_PATTERN = /^@[a-z]+-[a-z]+(-\d{1,4})?$/;

export function generateHandle(withSuffix = false): string {
  const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
  const base = `@${pick(ADJECTIVES)}-${pick(ANIMALS)}`;
  if (!withSuffix) return base;
  return `${base}-${Math.floor(Math.random() * 10_000)}`;
}
