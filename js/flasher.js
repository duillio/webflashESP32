import { md5Hex } from "./md5.js";

const ESPTOOL_VERSION = "0.6.0";
const CDN_URLS = [
  `https://unpkg.com/esptool-js@${ESPTOOL_VERSION}/bundle.js`,
  `https://cdn.jsdelivr.net/npm/esptool-js@${ESPTOOL_VERSION}/bundle.js`,
];

export const ESP_USB_FILTERS = [
  { usbVendorId: 0x303a }, // Espressif ESP32-S3 / S2 / C3 / C6 native USB
  { usbVendorId: 0x10c4 }, // Silicon Labs CP210x
  { usbVendorId: 0x1a86 }, // WCH CH340 / CH9102
  { usbVendorId: 0x0403 }, // FTDI
];

const KNOWN_USB_DEVICES = {
  "303a:1001": "Espressif ESP32-S3 USB JTAG/Serial",
  "303a:0009": "Espressif ESP32-S3 USB OTG",
  "303a:1002": "Espressif USB Bridge",
  "10c4:ea60": "Silicon Labs CP210x UART",
  "1a86:55d4": "WCH CH9102 USB-Serial",
  "1a86:7523": "WCH CH340 USB-Serial",
  "0403:6001": "FTDI FT232R USB-Serial",
};

const KNOWN_VENDORS = {
  "303a": "Espressif Systems",
  "10c4": "Silicon Labs",
  "1a86": "WCH",
  "0403": "FTDI",
};

export function describePort(port) {
  if (!port || typeof port.getInfo !== "function") {
    return { vidPid: "Desconhecido", label: "Porta Serial", isEspressif: false };
  }
  const info = port.getInfo() || {};
  if (info.usbVendorId == null) {
    return { vidPid: "Serial", label: "Porta Serial do Sistema", isEspressif: false };
  }
  const vid = info.usbVendorId.toString(16).padStart(4, "0");
  const pid = (info.usbProductId ?? 0).toString(16).padStart(4, "0");
  const key = `${vid}:${pid}`;
  const label =
    KNOWN_USB_DEVICES[key] ||
    (KNOWN_VENDORS[vid] ? `${KNOWN_VENDORS[vid]} (${key.toUpperCase()})` : `USB Serial (${key.toUpperCase()})`);
  return {
    vidPid: key.toUpperCase(),
    label,
    isEspressif: vid === "303a",
  };
}

let cachedLib = null;

export async function loadEsptoolLib() {
  if (cachedLib) return cachedLib;
  let lastErr = null;
  for (const url of CDN_URLS) {
    try {
      const mod = await import(url);
      if (mod?.ESPLoader && mod?.Transport) {
        cachedLib = {
          ESPLoader: mod.ESPLoader,
          Transport: mod.Transport,
          version: ESPTOOL_VERSION,
          source: url,
        };
        return cachedLib;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Não foi possível carregar esptool-js@${ESPTOOL_VERSION} via CDN. Verifique sua conexão com a internet. (${lastErr?.message || "erro desconhecido"})`
  );
}

const JEDEC_FLASH_SIZES_BYTES = {
  0x12: 256 * 1024,
  0x13: 512 * 1024,
  0x14: 1 * 1024 * 1024,
  0x15: 2 * 1024 * 1024,
  0x16: 4 * 1024 * 1024,
  0x17: 8 * 1024 * 1024,
  0x18: 16 * 1024 * 1024,
  0x19: 32 * 1024 * 1024,
  0x1a: 64 * 1024 * 1024,
  0x1b: 128 * 1024 * 1024,
};

function decodeFlashIdBytes(flashId) {
  if (typeof flashId !== "number" || !Number.isFinite(flashId)) return null;
  const sizeByte = (flashId >> 16) & 0xff;
  return JEDEC_FLASH_SIZES_BYTES[sizeByte] || null;
}

function parseFlashSizeToBytes(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    // esptool-js getFlashSize returns KB (e.g. 16384 for 16MB)
    return raw <= 262144 ? raw * 1024 : raw;
  }
  const m = String(raw).trim().match(/^(\d+(?:\.\d+)?)\s*(MB|KB|B)?$/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = (m[2] || "KB").toUpperCase();
  if (unit === "MB") return Math.round(val * 1024 * 1024);
  if (unit === "KB") return Math.round(val * 1024);
  return Math.round(val);
}

function formatFlashBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes)) return null;
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

export class EspFlasherController {
  constructor() {
    this.port = null;
    this.transport = null;
    this.esploader = null;
    this.connected = false;
    this.busy = false;
    this.chipInfo = null;
  }

  async connect(port, { baudrate = 921600, terminal }) {
    if (this.connected) {
      await this.disconnect();
    }

    const { ESPLoader, Transport } = await loadEsptoolLib();
    this.port = port;
    this.transport = new Transport(port, false);
    this.esploader = new ESPLoader({
      transport: this.transport,
      baudrate: Number(baudrate) || 921600,
      terminal,
    });

    try {
      const chipName = await this.esploader.main();
      let mac = "—";
      let flashSize = "—";
      let description = chipName;

      try {
        if (this.esploader.chip?.readMac) {
          mac = await this.esploader.chip.readMac(this.esploader);
        }
      } catch {
        // optional telemetry
      }

      let flashSizeBytes = null;
      try {
        flashSizeBytes = parseFlashSizeToBytes(this.esploader.flashSize);
        if (!flashSizeBytes && typeof this.esploader.getFlashSize === "function") {
          flashSizeBytes = parseFlashSizeToBytes(await this.esploader.getFlashSize());
        }
        if (!flashSizeBytes && typeof this.esploader.readFlashId === "function") {
          const fid = await this.esploader.readFlashId();
          flashSizeBytes = decodeFlashIdBytes(fid);
        }
        if (flashSizeBytes) {
          flashSize = formatFlashBytes(flashSizeBytes);
        }
      } catch {
        // optional telemetry
      }

      try {
        if (this.esploader.chip?.getChipDescription) {
          description = await this.esploader.chip.getChipDescription(this.esploader);
        }
      } catch {
        // optional telemetry
      }

      const shortChip =
        this.esploader.chip?.CHIP_NAME ||
        String(chipName || "ESP32").split(" ")[0];

      this.connected = true;
      this.chipInfo = {
        chip: shortChip,
        description,
        mac: typeof mac === "string" ? mac.toUpperCase() : "—",
        flashSize,
        flashSizeBytes,
      };
      return this.chipInfo;
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  async writeFirmware({
    fileArray,
    flashMode = "keep",
    flashFreq = "keep",
    flashSize = "keep",
    eraseAll = false,
    autoReset = true,
    onProgress,
  }) {
    if (!this.connected || !this.esploader) {
      throw new Error("Dispositivo não está conectado em modo bootloader.");
    }
    this.busy = true;
    try {
      const normalizedFiles = fileArray.map((item) => ({
        data: item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data),
        address: item.address,
      }));

      await this.esploader.writeFlash({
        fileArray: normalizedFiles,
        flashMode,
        flashFreq,
        flashSize,
        eraseAll: Boolean(eraseAll),
        compress: true,
        reportProgress: (fileIndex, written, total) => {
          if (typeof onProgress === "function") {
            onProgress(fileIndex, written, total);
          }
        },
        calculateMD5Hash: (image) => {
          if (image instanceof Uint8Array) {
            return md5Hex(image);
          }
          if (typeof image === "string") {
            const bytes = new Uint8Array(image.length);
            for (let i = 0; i < image.length; i++) {
              bytes[i] = image.charCodeAt(i) & 0xff;
            }
            return md5Hex(bytes);
          }
          return md5Hex(new Uint8Array(image));
        },
      });

      if (autoReset) {
        await this.hardReset();
      }
    } finally {
      this.busy = false;
    }
  }

  async readFirmware({ address = 0, size, onProgress }) {
    if (!this.connected || !this.esploader) {
      throw new Error("Dispositivo não está conectado em modo bootloader.");
    }
    if (typeof this.esploader.readFlash !== "function") {
      throw new Error("A versão carregada do esptool-js não suporta readFlash.");
    }
    if (!Number.isFinite(address) || address < 0 || !Number.isFinite(size) || size <= 0) {
      throw new Error("Endereço ou tamanho inválido para backup da Flash.");
    }

    this.busy = true;
    try {
      const data = await this.esploader.readFlash(
        address,
        size,
        (_packet, progress, totalSize) => {
          if (typeof onProgress === "function") {
            onProgress(progress, totalSize || size);
          }
        }
      );
      return data instanceof Uint8Array ? data : new Uint8Array(data);
    } finally {
      this.busy = false;
    }
  }

  async eraseFlash() {
    if (!this.connected || !this.esploader) {
      throw new Error("Dispositivo não está conectado.");
    }
    this.busy = true;
    try {
      await this.esploader.eraseFlash();
    } finally {
      this.busy = false;
    }
  }

  async hardReset() {
    if (!this.esploader && !this.transport) return;
    try {
      if (typeof this.esploader?.after === "function") {
        await this.esploader.after("hard_reset");
        return;
      }
    } catch {
      // Fallback to manual DTR/RTS pulse below
    }

    if (this.transport) {
      try {
        await this.transport.setDTR(false);
        await this.transport.setRTS(true);
        await new Promise((r) => setTimeout(r, 100));
        await this.transport.setRTS(false);
      } catch {
        // USB-JTAG devices sometimes disconnect immediately on reset
      }
    }
  }

  async disconnect() {
    try {
      if (this.transport) {
        await this.transport.disconnect();
      }
    } catch {
      // ignore close errors if cable was unplugged
    }
    this.transport = null;
    this.esploader = null;
    this.connected = false;
    this.busy = false;
    this.chipInfo = null;
  }
}
