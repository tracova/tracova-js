interface Line {
  price: number;
}

export function totalOf(lines: Line[] | undefined): number {
  return lines!.reduce((sum, line) => sum + line.price, 0);
}
