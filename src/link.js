// A command/response channel over a byte stream that ends replies with the ELM327 '>' prompt.
// Transport-agnostic: give it a writer (bytes -> Promise) and feed received bytes to receive().

const encoder = new TextEncoder();
const decoder = new TextDecoder('latin1');

export class PromptLink {
  /**
   * @param {(bytes: Uint8Array) => Promise<void>} write
   * @param {{ chunkSize?: number, log?: (entry: object) => void }} [options]
   */
  constructor(write, { chunkSize = 20, log = () => {} } = {}) {
    this.write = write;
    this.chunkSize = chunkSize;
    this.log = log;
    this.buffer = '';
    this.waiter = null;
    this.queue = Promise.resolve();
    this.bytesReceived = 0;
  }

  /** Feed bytes received from the device. */
  receive(bytes) {
    this.bytesReceived += bytes.length;
    this.log({ dir: 'rx', bytes });
    this.buffer += decoder.decode(bytes);
    if (this.waiter && this.buffer.includes('>')) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve();
    }
  }

  /**
   * Send a command (CR appended) and wait for the '>' prompt.
   * Resolves { text, timedOut, ms }. Commands are serialized.
   */
  command(cmd, timeoutMs = 3000) {
    return this.#enqueue(() => this.#run(cmd, timeoutMs));
  }

  /**
   * Wait until nothing has arrived for quietMs (giving up after maxMs) and drop what did.
   * For use after a command timed out: its reply may still be on the way, and would otherwise
   * be read as the answer to the next command.
   */
  settle(quietMs = 500, maxMs = 5000) {
    return this.#enqueue(async () => {
      const giveUp = Date.now() + maxMs;
      let seen;
      do {
        seen = this.bytesReceived;
        await new Promise((resolve) => setTimeout(resolve, quietMs));
      } while (seen !== this.bytesReceived && Date.now() < giveUp);
      this.buffer = '';
    });
  }

  #enqueue(run) {
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  async #run(cmd, timeoutMs) {
    this.buffer = '';
    const started = Date.now();
    const done = new Promise((resolve) => {
      this.waiter = { resolve };
    });
    const bytes = encoder.encode(`${cmd}\r`);
    this.log({ dir: 'tx', bytes, text: cmd });
    for (let i = 0; i < bytes.length; i += this.chunkSize) {
      await this.write(bytes.slice(i, i + this.chunkSize));
    }
    let timer;
    const timedOut = await Promise.race([
      done.then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
      }),
    ]);
    clearTimeout(timer);
    this.waiter = null;
    const text = this.buffer;
    this.buffer = '';
    return { text, timedOut, ms: Date.now() - started };
  }
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export function toAscii(bytes) {
  return Array.from(bytes, (b) => (b === 0x0d ? '\\r' : b === 0x0a ? '\\n' : b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
}
