export type GenerationDestination = 'local' | 'server';

/** Local-only generation tools use browser data and have no server project API path. */
export function localOnlyOperationsEnabled(destination: GenerationDestination): boolean {
  return destination === 'local';
}
