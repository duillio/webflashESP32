/**
 * Lightweight Web Serial Monitor controller for ESP32-S3.
 */
export class SerialMonitorController {
  constructor() {
    this.port = null;
    this.reader = null;
    this.running = false;
    this._readLoopPromise = null;
  }

  async start(port, { baudRate = 115200, onData, onError, onClose }) {
    if (this.running) {
      await this.stop();
    }

    this.port = port;
    if (!port.readable) {
      await port.open({ baudRate: Number(baudRate) || 115200 });
    }

    this.running = true;
    const decoder = new TextDecoder("utf-8", { fatal: false });

    this._readLoopPromise = (async () => {
      try {
        while (this.running && this.port?.readable) {
          this.reader = this.port.readable.getReader();
          try {
            while (this.running) {
              const { value, done } = await this.reader.read();
              if (done) break;
              if (value && typeof onData === "function") {
                onData(decoder.decode(value, { stream: true }));
              }
            }
          } finally {
            try {
              this.reader.releaseLock();
            } catch {
              // ignore
            }
            this.reader = null;
          }
        }
      } catch (err) {
        if (this.running && typeof onError === "function") {
          onError(err);
        }
      } finally {
        const wasRunning = this.running;
        this.running = false;
        if (wasRunning && typeof onClose === "function") {
          onClose();
        }
      }
    })();
  }

  async send(text) {
    if (!this.running || !this.port?.writable) {
      throw new Error("Monitor serial não está aberto.");
    }
    const writer = this.port.writable.getWriter();
    try {
      const encoded = new TextEncoder().encode(text);
      await writer.write(encoded);
    } finally {
      writer.releaseLock();
    }
  }

  async resetBoard() {
    if (!this.running || !this.port) return;
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await new Promise((r) => setTimeout(r, 120));
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
  }

  async stop() {
    this.running = false;
    try {
      if (this.reader) {
        await this.reader.cancel();
      }
    } catch {
      // ignore
    }

    if (this._readLoopPromise) {
      try {
        await this._readLoopPromise;
      } catch {
        // ignore
      }
      this._readLoopPromise = null;
    }

    try {
      if (this.port && (this.port.readable || this.port.writable)) {
        await this.port.close();
      }
    } catch {
      // ignore
    }
  }
}
