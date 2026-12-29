/**
 * One value per process. Next builds the start hook (src/instrumentation.ts) and the API routes as separate bundles,
 * each with its own copy of a module: what they share has to live on `globalThis`.
 */
export function processState<T>(name: string, create: () => T): T {
  const store = globalThis as unknown as Record<symbol, T | undefined>
  return store[Symbol.for(`mallow.${name}`)] ??= create()
}
