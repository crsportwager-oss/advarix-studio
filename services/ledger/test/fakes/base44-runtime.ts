// Test stand-in for Base44's "base44:runtime" virtual module (secrets come from a map).
const values = new Map<string, string>();
export const secrets = { get: (name: string) => values.get(name) };
export function setSecret(name: string, value: string | undefined): void {
  if (value === undefined) values.delete(name);
  else values.set(name, value);
}
