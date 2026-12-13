export function normalizeNameQuery(value: string | null | undefined): string {
  return (value ?? "").trim();
}
