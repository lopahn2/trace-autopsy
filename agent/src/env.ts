import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/** The project root */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Loads settings. Only the first file found is used.
 *   1. the file TRACE_AUTOPSY_ENV points to
 *   2. .env in the project root
 *   3. ~/.config/trace-autopsy/.env  (outside the repository, so values cannot be committed)
 * Variables already set in the environment are not overwritten.
 */
export function loadEnv(): string | null {
  const candidates = [process.env.TRACE_AUTOPSY_ENV, join(ROOT, '.env'), join(homedir(), '.config', 'trace-autopsy', '.env')];
  for (const file of candidates) {
    if (file && existsSync(file)) {
      process.loadEnvFile(file);
      return file;
    }
  }
  return null;
}

/** Reads `--name value` arguments. A flag without a value is true. */
export function args(argv = process.argv.slice(2)): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const each = argv[i]!;
    if (!each.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[each.slice(2)] = next;
      i += 1;
    } else {
      out[each.slice(2)] = true;
    }
  }
  return out;
}
