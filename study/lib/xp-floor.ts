let floor = 0;

export function bumpXpFloor(value: number): void {
  if (value > floor) floor = value;
}

export function xpFloor(): number {
  return floor;
}
