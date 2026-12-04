// -----------------------------------------------------------------------------
// Small persistence under /data (the only writable path of the container): the
// outcome of the last message of each target and the times of the messages of
// the last 24 hours, so the daily limit, the devices and the widget survive a
// restart. Losing the file only resets them. (Adapted from
// guim31/gladys-notify-events.)
// -----------------------------------------------------------------------------

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '@gladysassistant/integration-sdk';
import { createFailureLog } from './log.js';

const logger = createLogger({ name: 'aws-store' });
const FILE_NAME = 'aws-state.json';

export class Store {
  constructor(directory = process.env.AWS_DATA_DIR || '/data') {
    this.directory = directory;
    this.path = join(directory, FILE_NAME);
    this.pending = null;
    this.writing = null;
    // A read-only or full volume fails every write (each delivery): say it once.
    this.writeLog = createFailureLog(logger, { recovered: `Writing ${this.path} works again` });
  }

  async load() {
    try {
      const data = JSON.parse(await readFile(this.path, 'utf8'));
      return data && typeof data === 'object' ? data : {};
    } catch (err) {
      if (err.code !== 'ENOENT') {
        logger.warn(`Cannot read ${this.path}: ${err.message}`);
      }
      return {};
    }
  }

  // Writes are coalesced and atomic (temporary file + rename): a crash never
  // leaves half a JSON file behind.
  save(data) {
    this.latest = data;
    if (!this.pending) {
      // Chained after the write in progress, if any: one writer at a time.
      this.pending = (this.writing ?? Promise.resolve()).then(async () => {
        const snapshot = this.latest;
        this.pending = null;
        try {
          await mkdir(this.directory, { recursive: true });
          const temporary = `${this.path}.tmp`;
          await writeFile(temporary, JSON.stringify(snapshot));
          await rename(temporary, this.path);
          this.writeLog.ok();
        } catch (err) {
          this.writeLog.fail(`Cannot write ${this.path}: ${err.message}`);
        }
      });
      this.writing = this.pending;
    }
    return this.pending;
  }

  /** Resolves once every write requested so far is on disk. */
  flush() {
    return this.writing ?? Promise.resolve();
  }
}
