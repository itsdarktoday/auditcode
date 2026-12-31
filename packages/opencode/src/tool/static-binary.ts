export function binaryOnPath(name: string) {
  return Boolean(Bun.which(name))
}
