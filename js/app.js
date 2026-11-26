import {
  ESP_USB_FILTERS,
  EspFlasherController,
  describePort,
  loadEsptoolLib,
} from "./flasher.js";
import { SerialMonitorController } from "./monitor.js";
import { sha256Short } from "./md5.js";

const $ = (id) => document.getElementById(id);

const ui = {
  browserWarning: $("browserWarning"),
  usbStatusPill: $("usbStatusPill"),
  usbStatusText: $("usbStatusText"),
  usbDeviceTag: $("usbDeviceTag"),
  boardStage: $("boardStage"),
  svgScreenLine1: $("svgScreenLine1"),
  svgScreenLine2: $("svgScreenLine2"),
  svgProgressFill: $("svgProgressFill"),

  btnConnect: $("btnConnect"),
  btnConnectLabel: $("btnConnectLabel"),
  btnDisconnect: $("btnDisconnect"),
  chkShowAllPorts: $("chkShowAllPorts"),
  selBaudrate: $("selBaudrate"),
  authorizedPortsBox: $("authorizedPortsBox"),
  authorizedPortsText: $("authorizedPortsText"),
  btnQuickConnect: $("btnQuickConnect"),

  infoChip: $("infoChip"),
  infoFlash: $("infoFlash"),
  infoMac: $("infoMac"),
  infoUsbId: $("infoUsbId"),
  chipMismatchWarn: $("chipMismatchWarn"),
  btnResetBoard: $("btnResetBoard"),
  btnEraseFlash: $("btnEraseFlash"),

  dropZone: $("dropZone"),
  singleFileInput: $("singleFileInput"),
  singleFileCard: $("singleFileCard"),
  singleFileName: $("singleFileName"),
  singleFileStats: $("singleFileStats"),
  btnClearSingleFile: $("btnClearSingleFile"),
  singleOffsetInput: $("singleOffsetInput"),
  offsetSmartHint: $("offsetSmartHint"),

  partitionRows: $("partitionRows"),
  btnAddPartitionRow: $("btnAddPartitionRow"),
  btnApplyS3Template: $("btnApplyS3Template"),

  catalogList: $("catalogList"),
  btnReloadCatalog: $("btnReloadCatalog"),

  selFlashMode: $("selFlashMode"),
  selFlashFreq: $("selFlashFreq"),
  selFlashSize: $("selFlashSize"),
  chkEraseAll: $("chkEraseAll"),
  chkAutoReset: $("chkAutoReset"),

  progressLabel: $("progressLabel"),
  progressMeta: $("progressMeta"),
  progressBar: $("progressBar"),
  btnFlash: $("btnFlash"),
  btnFlashLabel: $("btnFlashLabel"),

  backupFullSizeTag: $("backupFullSizeTag"),
  backupCustomFields: $("backupCustomFields"),
  backupAddrInput: $("backupAddrInput"),
  backupSizeInput: $("backupSizeInput"),
  backupSizeUnit: $("backupSizeUnit"),
  backupProgressLabel: $("backupProgressLabel"),
  backupProgressMeta: $("backupProgressMeta"),
  backupProgressBar: $("backupProgressBar"),
  btnStartBackup: $("btnStartBackup"),
  btnStartBackupLabel: $("btnStartBackupLabel"),
  backupResultCard: $("backupResultCard"),
  backupResultName: $("backupResultName"),
  backupResultStats: $("backupResultStats"),
  btnDownloadBackupAgain: $("btnDownloadBackupAgain"),
  btnLoadBackupToFlasher: $("btnLoadBackupToFlasher"),

  selMonitorBaud: $("selMonitorBaud"),
  btnMonitorStart: $("btnMonitorStart"),
  btnMonitorStop: $("btnMonitorStop"),
  btnMonitorReset: $("btnMonitorReset"),
  chkMonitorAutoScroll: $("chkMonitorAutoScroll"),
  btnMonitorClear: $("btnMonitorClear"),
  monitorOutput: $("monitorOutput"),
  monitorSendForm: $("monitorSendForm"),
  monitorInput: $("monitorInput"),
  selLineEnding: $("selLineEnding"),
  btnMonitorSend: $("btnMonitorSend"),

  libVersionTag: $("libVersionTag"),
  logOutput: $("logOutput"),
  btnCopyLog: $("btnCopyLog"),
  btnClearLog: $("btnClearLog"),

  btnBootGuide: $("btnBootGuide"),
  bootModal: $("bootModal"),
  btnCloseBootModal: $("btnCloseBootModal"),
};

const state = {
  activeMode: "single", // single | multi | catalog
  backupPreset: "full", // full | nvs | custom
  lastBackup: null, // { filename, bytes, address, sha256 }
  selectedPort: null,
  authorizedPorts: [],
  singleFile: null, // { name, bytes, offset, sha256 }
  multiRows: [], // [{ id, offset, name, bytes }]
  catalogItems: [],
  selectedCatalogId: null,
  flashStartTime: 0,
};

const flasher = new EspFlasherController();
const monitor = new SerialMonitorController();

/* ================= Logging ================= */

function timestamp() {
  return new Date().toLocaleTimeString("pt-BR", { hour12: false });
}

function appendLog(message, level = "info") {
  const line = document.createElement("span");
  line.className = `log-line log-${level}`;

  const timeEl = document.createElement("span");
  timeEl.className = "log-time";
  timeEl.textContent = `[${timestamp()}]`;

  line.appendChild(timeEl);
  line.appendChild(document.createTextNode(message));
  ui.logOutput.appendChild(line);
  ui.logOutput.scrollTop = ui.logOutput.scrollHeight;
}

let rawLineBuffer = "";
const espTerminal = {
  clean() {
    rawLineBuffer = "";
  },
  writeLine(data) {
    const clean = String(data ?? "").replace(/\r/g, "").trim();
    if (clean) appendLog(clean, "raw");
  },
  write(data) {
    rawLineBuffer += String(data ?? "");
    const parts = rawLineBuffer.split(/\r?\n/);
    rawLineBuffer = parts.pop() ?? "";
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed) appendLog(trimmed, "raw");
    }
  },
};

/* ================= Helpers ================= */

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function parseHexOffset(raw) {
  const str = String(raw ?? "").trim();
  if (!str) return NaN;
  const parsed = str.startsWith("0x") || str.startsWith("0X")
    ? parseInt(str, 16)
    : parseInt(str, 16);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
}

function setBoardVisual(boardState, line1, line2, progressPct = 0) {
  ui.boardStage.dataset.state = boardState;
  if (line1 != null) ui.svgScreenLine1.textContent = line1;
  if (line2 != null) ui.svgScreenLine2.textContent = line2;
  const clamped = Math.max(0, Math.min(100, progressPct));
  ui.svgProgressFill.setAttribute("width", String((154 * clamped) / 100));
}

function setStatusPill(type, text) {
  ui.usbStatusPill.className = `status-pill status-${type}`;
  ui.usbStatusText.textContent = text;
}

function setProgress(pct, label, meta) {
  const clamped = Math.max(0, Math.min(100, pct));
  ui.progressBar.style.width = `${clamped.toFixed(1)}%`;
  if (label != null) ui.progressLabel.textContent = label;
  if (meta != null) ui.progressMeta.textContent = meta;
  ui.svgProgressFill.setAttribute("width", String((154 * clamped) / 100));
}

function hasValidFirmwareSelection() {
  if (state.activeMode === "single") {
    return Boolean(
      state.singleFile &&
        state.singleFile.bytes.length > 0 &&
        Number.isFinite(parseHexOffset(ui.singleOffsetInput.value))
    );
  }
  if (state.activeMode === "multi") {
    const validRows = state.multiRows.filter(
      (r) => r.bytes && r.bytes.length > 0 && Number.isFinite(parseHexOffset(r.offset))
    );
    return validRows.length > 0;
  }
  if (state.activeMode === "catalog") {
    return Boolean(
      state.catalogItems.find((item) => item.id === state.selectedCatalogId)
    );
  }
  return false;
}

function updateActionStates() {
  const isConnected = flasher.connected;
  const isBusy = flasher.busy;

  ui.btnConnect.classList.toggle("hidden", isConnected);
  ui.btnDisconnect.classList.toggle("hidden", !isConnected);
  ui.btnDisconnect.disabled = isBusy;
  ui.btnResetBoard.disabled = !isConnected || isBusy;
  ui.btnEraseFlash.disabled = !isConnected || isBusy;
  ui.btnFlash.disabled = !isConnected || isBusy || !hasValidFirmwareSelection();

  if (!isConnected) {
    ui.btnFlashLabel.textContent = "Conecte o T-Embed para Gravar";
  } else if (isBusy) {
    ui.btnFlashLabel.textContent = "Operação em andamento...";
  } else if (!hasValidFirmwareSelection()) {
    ui.btnFlashLabel.textContent = "Selecione um arquivo .bin para gravar";
  } else {
    ui.btnFlashLabel.textContent = "Gravar Firmware no T-Embed";
  }

  // Backup button & full-flash tag
  const fullBytes = flasher.chipInfo?.flashSizeBytes || 16 * 1024 * 1024;
  ui.backupFullSizeTag.textContent = flasher.chipInfo?.flashSize && flasher.chipInfo.flashSize !== "—"
    ? flasher.chipInfo.flashSize
    : `${Math.round(fullBytes / (1024 * 1024))} MB`;

  const backupRange = resolveBackupRange();
  ui.btnStartBackup.disabled = !isConnected || isBusy || !backupRange;
  if (!isConnected) {
    ui.btnStartBackupLabel.textContent = "Conecte o ESP32 para fazer Backup";
  } else if (isBusy) {
    ui.btnStartBackupLabel.textContent = "Lendo memória Flash...";
  } else if (!backupRange) {
    ui.btnStartBackupLabel.textContent = "Endereço ou tamanho inválido";
  } else {
    ui.btnStartBackupLabel.textContent = `Iniciar Backup (${formatBytes(backupRange.size)}) e Baixar .bin`;
  }
}

/* ================= USB Detection ================= */

async function refreshAuthorizedPorts() {
  if (!("serial" in navigator)) return;
  try {
    const ports = await navigator.serial.getPorts();
    state.authorizedPorts = ports;

    if (flasher.connected || monitor.running) {
      ui.authorizedPortsBox.classList.add("hidden");
      return;
    }

    if (ports.length > 0) {
      const preferred =
        ports.find((p) => describePort(p).isEspressif) || ports[0];
      state.selectedPort = preferred;
      const desc = describePort(preferred);

      ui.authorizedPortsBox.classList.remove("hidden");
      ui.authorizedPortsText.textContent = `USB detectado: ${desc.label}`;
      ui.usbDeviceTag.textContent = desc.vidPid;
      ui.infoUsbId.textContent = desc.vidPid;
      setStatusPill("detected", "USB Detectado");
      setBoardVisual("detected", "USB DETECTADO", desc.vidPid, 0);
    } else {
      ui.authorizedPortsBox.classList.add("hidden");
      ui.usbDeviceTag.textContent = "Nenhum selecionado";
      ui.infoUsbId.textContent = "—";
      setStatusPill("disconnected", "Aguardando USB");
      setBoardVisual("idle", "DESCONECTADO", "Conecte via USB-C", 0);
    }
  } catch (err) {
    appendLog(`Erro ao verificar portas autorizadas: ${err.message}`, "warn");
  }
}

async function requestUsbPort() {
  const options = ui.chkShowAllPorts.checked ? {} : { filters: ESP_USB_FILTERS };
  return navigator.serial.requestPort(options);
}

async function connectToPort(port) {
  if (monitor.running) {
    appendLog("Fechando Monitor Serial antes de entrar em modo Bootloader...", "info");
    await stopMonitor();
  }

  const desc = describePort(port);
  state.selectedPort = port;
  ui.usbDeviceTag.textContent = desc.vidPid;
  ui.infoUsbId.textContent = desc.vidPid;

  ui.btnConnect.disabled = true;
  ui.btnQuickConnect.disabled = true;
  ui.btnConnectLabel.textContent = "Sincronizando bootloader...";
  setStatusPill("detected", "Conectando...");
  setBoardVisual("detected", "SINCRONIZANDO...", "Aguarde bootloader", 15);
  appendLog(`Conectando em ${desc.label} (${desc.vidPid}) a ${ui.selBaudrate.value} bps...`, "info");

  try {
    const info = await flasher.connect(port, {
      baudrate: Number(ui.selBaudrate.value),
      terminal: espTerminal,
    });

    ui.infoChip.textContent = info.description || info.chip;
    ui.infoChip.title = info.description || info.chip;
    ui.infoFlash.textContent = info.flashSize;
    ui.infoMac.textContent = info.mac;
    ui.authorizedPortsBox.classList.add("hidden");

    const isS3 = String(info.chip || info.description || "").toUpperCase().includes("ESP32-S3");
    ui.chipMismatchWarn.classList.toggle("hidden", isS3);

    setStatusPill("connected", `Conectado · ${info.chip}`);
    setBoardVisual("connected", info.chip.toUpperCase(), `Flash ${info.flashSize} · Pronto`, 0);
    appendLog(
      `Conectado com sucesso! Chip: ${info.description} | Flash: ${info.flashSize} | MAC: ${info.mac}`,
      "ok"
    );
  } catch (err) {
    appendLog(`Falha ao conectar: ${err.message}`, "err");
    appendLog(
      'Dica: se a placa não respondeu, clique em "Modo Bootloader" no topo e repita segurando o botão do encoder.',
      "warn"
    );
    setStatusPill("error", "Falha na conexão");
    setBoardVisual("error", "ERRO DE CONEXÃO", "Tente Modo Bootloader", 0);
    await refreshAuthorizedPorts();
  } finally {
    ui.btnConnect.disabled = false;
    ui.btnQuickConnect.disabled = false;
    ui.btnConnectLabel.textContent = "Detectar e Conectar USB";
    updateActionStates();
  }
}

async function disconnectPort() {
  await flasher.disconnect();
  ui.infoChip.textContent = "—";
  ui.infoFlash.textContent = "—";
  ui.infoMac.textContent = "—";
  ui.chipMismatchWarn.classList.add("hidden");
  appendLog("Dispositivo desconectado.", "info");
  setProgress(0, "Pronto para gravar", "0%");
  await refreshAuthorizedPorts();
  updateActionStates();
}

/* ================= Single File Mode ================= */

function evaluateSingleFileHint() {
  if (!state.singleFile) {
    ui.offsetSmartHint.classList.add("hidden");
    return;
  }
  const offset = parseHexOffset(ui.singleOffsetInput.value);
  const nameLower = state.singleFile.name.toLowerCase();
  const magic = state.singleFile.bytes[0];
  let hint = "";

  if (!Number.isFinite(offset)) {
    hint = "Endereço hexadecimal inválido. Use um valor como 0x0 ou 0x10000.";
  } else if (nameLower.includes("merged") && offset !== 0) {
    hint = 'Este arquivo parece ser um firmware completo ("merged"). Normalmente ele deve ser gravado em 0x0.';
  } else if (offset === 0 && magic !== 0xe9) {
    hint = `Aviso: o primeiro byte deste arquivo é 0x${magic.toString(16).padStart(2, "0").toUpperCase()} (um bootloader ESP32-S3 válido em 0x0 normalmente começa com 0xE9).`;
  } else if (nameLower.includes("bootloader") && offset !== 0) {
    hint = "No ESP32-S3, o bootloader fica no endereço 0x0 (diferente do ESP32 clássico que usa 0x1000).";
  }

  ui.offsetSmartHint.textContent = hint;
  ui.offsetSmartHint.classList.toggle("hidden", !hint);
}

async function handleSingleFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const hash = await sha256Short(bytes);

  state.singleFile = {
    name: file.name,
    bytes,
    sha256: hash,
  };

  // Auto-select smart default offset based on filename
  const lower = file.name.toLowerCase();
  let defaultOffset = "0x0";
  if (
    !lower.includes("merged") &&
    !lower.includes("full") &&
    !lower.includes("factory") &&
    !lower.includes("bootloader") &&
    (lower.includes("app") || lower === "firmware.bin")
  ) {
    defaultOffset = "0x10000";
  }
  setSingleOffset(defaultOffset);

  ui.singleFileName.textContent = file.name;
  ui.singleFileStats.textContent = `${formatBytes(bytes.length)} · SHA-256: ${hash}`;
  ui.singleFileCard.classList.remove("hidden");
  ui.dropZone.classList.add("hidden");

  appendLog(`Arquivo carregado: ${file.name} (${formatBytes(bytes.length)}, offset ${defaultOffset})`, "info");
  evaluateSingleFileHint();
  updateActionStates();
}

function setSingleOffset(hexStr) {
  ui.singleOffsetInput.value = hexStr;
  document.querySelectorAll(".preset-chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.offset.toLowerCase() === hexStr.toLowerCase());
  });
  evaluateSingleFileHint();
  updateActionStates();
}

/* ================= Multi-partition Mode ================= */

let rowIdSeq = 1;

function addPartitionRow(offset = "0x10000", placeholder = "Selecionar .bin...") {
  const id = rowIdSeq++;
  const rowState = { id, offset, name: "", bytes: null, placeholder };
  state.multiRows.push(rowState);
  renderPartitionRows();
  updateActionStates();
}

function renderPartitionRows() {
  ui.partitionRows.innerHTML = "";
  for (const row of state.multiRows) {
    const el = document.createElement("div");
    el.className = "partition-row";

    const offsetInput = document.createElement("input");
    offsetInput.type = "text";
    offsetInput.className = "mono-input";
    offsetInput.value = row.offset;
    offsetInput.placeholder = "0x10000";
    offsetInput.addEventListener("input", () => {
      row.offset = offsetInput.value.trim();
      updateActionStates();
    });

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".bin";
    fileInput.hidden = true;

    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = `partition-file-btn ${row.bytes ? "has-file" : ""}`;
    fileBtn.innerHTML = `
      <span class="partition-file-name">${row.name ? `${row.name} (${formatBytes(row.bytes.length)})` : row.placeholder}</span>
      <span>Escolher</span>
    `;
    fileBtn.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      row.name = f.name;
      row.bytes = new Uint8Array(await f.arrayBuffer());
      appendLog(`Partição ${row.offset}: ${f.name} (${formatBytes(row.bytes.length)})`, "info");
      renderPartitionRows();
      updateActionStates();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.textContent = "×";
    delBtn.title = "Remover linha";
    delBtn.addEventListener("click", () => {
      state.multiRows = state.multiRows.filter((r) => r.id !== row.id);
      renderPartitionRows();
      updateActionStates();
    });

    el.append(offsetInput, fileBtn, fileInput, delBtn);
    ui.partitionRows.appendChild(el);
  }
}

function applyEsp32S3Template() {
  state.multiRows = [];
  addPartitionRow("0x0", "bootloader.bin (0x0)");
  addPartitionRow("0x8000", "partitions.bin (0x8000)");
  addPartitionRow("0xe000", "boot_app0.bin (opcional)");
  addPartitionRow("0x10000", "firmware.bin (0x10000)");
}

/* ================= Local Catalog Mode ================= */

async function loadCatalog() {
  ui.catalogList.innerHTML = `<div class="catalog-empty">Carregando catálogo...</div>`;
  try {
    const res = await fetch(`./firmwares/manifest.json?ts=${Date.now()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.catalogItems = Array.isArray(data.firmwares) ? data.firmwares : [];

    if (state.catalogItems.length === 0) {
      ui.catalogList.innerHTML = `
        <div class="catalog-empty">
          Nenhum firmware cadastrado ainda.<br/>
          Coloque seus arquivos <code>.bin</code> na pasta <code>firmwares/</code> e liste-os em <code>firmwares/manifest.json</code>.
        </div>`;
      state.selectedCatalogId = null;
      updateActionStates();
      return;
    }

    if (!state.catalogItems.some((i) => i.id === state.selectedCatalogId)) {
      state.selectedCatalogId = state.catalogItems[0].id;
    }
    renderCatalog();
  } catch (err) {
    state.catalogItems = [];
    state.selectedCatalogId = null;
    ui.catalogList.innerHTML = `
      <div class="catalog-empty">
        Não foi possível ler <code>firmwares/manifest.json</code> (${err.message}).<br/>
        Use o script <code>iniciar.bat</code> para servir o app via <code>http://localhost</code>.
      </div>`;
  }
  updateActionStates();
}

function renderCatalog() {
  ui.catalogList.innerHTML = "";
  for (const item of state.catalogItems) {
    const card = document.createElement("div");
    card.className = `catalog-item ${item.id === state.selectedCatalogId ? "selected" : ""}`;
    const partsLabel = (item.parts || [])
      .map((p) => `${p.path} @ ${p.offset}`)
      .join(" · ");
    card.innerHTML = `
      <div class="catalog-item-meta">
        <div class="catalog-item-title">
          <span>${item.name}</span>
          <span class="badge-chip">${item.version || "v1.0"}</span>
        </div>
        <div class="catalog-item-desc">${item.description || ""}</div>
        <div class="mono-muted">${partsLabel}</div>
      </div>
      <span class="btn btn-xs ${item.id === state.selectedCatalogId ? "btn-accent" : "btn-ghost"}">
        ${item.id === state.selectedCatalogId ? "Selecionado" : "Selecionar"}
      </span>
    `;
    card.addEventListener("click", () => {
      state.selectedCatalogId = item.id;
      renderCatalog();
      updateActionStates();
    });
    ui.catalogList.appendChild(card);
  }
}

/* ================= Flashing Execution ================= */

async function collectFilesToFlash() {
  if (state.activeMode === "single") {
    const offset = parseHexOffset(ui.singleOffsetInput.value);
    if (!state.singleFile || !Number.isFinite(offset)) {
      throw new Error("Selecione um arquivo .bin e um endereço hexadecimal válido.");
    }
    return [{ name: state.singleFile.name, address: offset, data: state.singleFile.bytes }];
  }

  if (state.activeMode === "multi") {
    const items = [];
    for (const row of state.multiRows) {
      if (!row.bytes) continue;
      const offset = parseHexOffset(row.offset);
      if (!Number.isFinite(offset)) {
        throw new Error(`Endereço inválido na partição "${row.name}": ${row.offset}`);
      }
      items.push({ name: row.name, address: offset, data: row.bytes });
    }
    if (items.length === 0) {
      throw new Error("Adicione pelo menos um arquivo .bin na lista de partições.");
    }
    return items;
  }

  if (state.activeMode === "catalog") {
    const item = state.catalogItems.find((i) => i.id === state.selectedCatalogId);
    if (!item || !Array.isArray(item.parts) || item.parts.length === 0) {
      throw new Error("Selecione um firmware válido do catálogo.");
    }
    const downloaded = [];
    for (const part of item.parts) {
      appendLog(`Baixando ${part.path}...`, "info");
      const res = await fetch(`./firmwares/${part.path}`);
      if (!res.ok) {
        throw new Error(
          `Arquivo "./firmwares/${part.path}" não encontrado (HTTP ${res.status}). Coloque o arquivo .bin na pasta firmwares/.`
        );
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const offset = parseHexOffset(part.offset);
      if (!Number.isFinite(offset)) {
        throw new Error(`Offset inválido no manifest.json: ${part.offset}`);
      }
      downloaded.push({ name: part.path, address: offset, data: bytes });
    }
    return downloaded;
  }

  throw new Error("Modo de gravação inválido.");
}

async function runFlash() {
  try {
    const files = await collectFilesToFlash();
    const totalBytes = files.reduce((acc, f) => acc + f.data.length, 0);

    setStatusPill("flashing", "Gravando Firmware...");
    setBoardVisual("flashing", "GRAVANDO...", `${files.length} arquivo(s)`, 2);
    setProgress(0, "Preparando gravação...", `0% · ${formatBytes(totalBytes)}`);
    state.flashStartTime = performance.now();
    updateActionStates();

    appendLog(
      `Iniciando gravação de ${files.length} arquivo(s) (${formatBytes(totalBytes)})...`,
      "info"
    );

    const completedPerFile = new Array(files.length).fill(0);

    await flasher.writeFirmware({
      fileArray: files,
      flashMode: ui.selFlashMode.value,
      flashFreq: ui.selFlashFreq.value,
      flashSize: ui.selFlashSize.value,
      eraseAll: ui.chkEraseAll.checked,
      autoReset: ui.chkAutoReset.checked,
      onProgress: (fileIndex, written, total) => {
        completedPerFile[fileIndex] = written;
        const overallWritten = completedPerFile.reduce((a, b) => a + b, 0);
        const pct = totalBytes > 0 ? (overallWritten / totalBytes) * 100 : (written / total) * 100;
        const elapsedSec = Math.max(0.1, (performance.now() - state.flashStartTime) / 1000);
        const speedKBs = (overallWritten / 1024 / elapsedSec).toFixed(1);
        const currentName = files[fileIndex]?.name || `Arquivo ${fileIndex + 1}`;

        setProgress(
          pct,
          `Gravando ${currentName} (${fileIndex + 1}/${files.length})`,
          `${pct.toFixed(1)}% · ${speedKBs} KB/s`
        );
        ui.svgScreenLine2.textContent = `${pct.toFixed(0)}% · ${speedKBs} KB/s`;
      },
    });

    const totalSec = ((performance.now() - state.flashStartTime) / 1000).toFixed(1);
    setProgress(100, "Firmware gravado e verificado com sucesso!", `100% · ${totalSec}s`);
    setStatusPill("connected", "Atualização Concluída");
    setBoardVisual("success", "CONCLUÍDO!", `Gravado em ${totalSec}s`, 100);
    appendLog(`Gravação concluída com sucesso em ${totalSec}s!`, "ok");

    if (ui.chkAutoReset.checked) {
      appendLog(
        "Placa reiniciada! Você pode abrir a aba Monitor Serial para acompanhar a inicialização.",
        "ok"
      );
      // On ESP32-S3 native USB, hard reset restarts USB stack, so clean up flasher session
      await flasher.disconnect();
      await refreshAuthorizedPorts();
    }
  } catch (err) {
    appendLog(`Erro durante a gravação: ${err.message}`, "err");
    setStatusPill("error", "Erro na gravação");
    setBoardVisual("error", "ERRO AO GRAVAR", "Veja o log abaixo", 0);
    setProgress(0, "Falha na gravação", "Erro");
  } finally {
    updateActionStates();
  }
}

/* ================= Flash Backup ================= */

function setBackupProgress(pct, label, meta) {
  const clamped = Math.max(0, Math.min(100, pct));
  ui.backupProgressBar.style.width = `${clamped.toFixed(1)}%`;
  if (label != null) ui.backupProgressLabel.textContent = label;
  if (meta != null) ui.backupProgressMeta.textContent = meta;
  ui.svgProgressFill.setAttribute("width", String((154 * clamped) / 100));
}

function resolveBackupRange() {
  if (state.backupPreset === "full") {
    const size = flasher.chipInfo?.flashSizeBytes || 16 * 1024 * 1024;
    return { address: 0, size, tag: formatBytes(size).replace(/\s+/g, "") };
  }
  if (state.backupPreset === "nvs") {
    return { address: 0, size: 0x10000, tag: "64KB_NVS" };
  }
  const address = parseHexOffset(ui.backupAddrInput.value);
  const rawSize = String(ui.backupSizeInput.value ?? "").trim();
  const unit = ui.backupSizeUnit.value;
  if (!Number.isFinite(address) || !rawSize) return null;

  let size = NaN;
  if (unit === "BYTES") {
    size = rawSize.toLowerCase().startsWith("0x")
      ? parseInt(rawSize, 16)
      : parseInt(rawSize, 10);
  } else {
    const num = parseFloat(rawSize.replace(",", "."));
    if (Number.isFinite(num) && num > 0) {
      size = Math.round(num * (unit === "MB" ? 1024 * 1024 : 1024));
    }
  }
  if (!Number.isFinite(size) || size <= 0) return null;
  return { address, size, tag: formatBytes(size).replace(/\s+/g, "") };
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.ceil(seconds);
  if (s < 60) return `~${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `~${m}m${String(rem).padStart(2, "0")}s`;
}

function triggerBinDownload(bytes, filename) {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function buildBackupFilename(address, sizeTag) {
  const chip = (flasher.chipInfo?.chip || "ESP32S3").replace(/[^A-Za-z0-9_-]/g, "");
  const macSuffix = (flasher.chipInfo?.mac || "")
    .replace(/:/g, "")
    .slice(-4)
    .toUpperCase();
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
  ].join("");
  const addrHex = `0x${address.toString(16)}`;
  return `backup_${chip}${macSuffix ? "_" + macSuffix : ""}_${addrHex}_${sizeTag}_${stamp}.bin`;
}

async function runBackup() {
  const range = resolveBackupRange();
  if (!range) {
    appendLog("Endereço ou tamanho inválido para backup.", "err");
    return;
  }

  const startTime = performance.now();
  const addrHex = `0x${range.address.toString(16)}`;
  setStatusPill("flashing", "Lendo Backup...");
  setBoardVisual("flashing", "LENDO BACKUP...", `${formatBytes(range.size)} @ ${addrHex}`, 2);
  setBackupProgress(0, `Lendo Flash em ${addrHex}...`, `0% · ${formatBytes(range.size)}`);
  updateActionStates();

  appendLog(
    `Iniciando backup da Flash: ${formatBytes(range.size)} a partir de ${addrHex}...`,
    "info"
  );

  try {
    const bytes = await flasher.readFirmware({
      address: range.address,
      size: range.size,
      onProgress: (readBytes, totalBytes) => {
        const pct = totalBytes > 0 ? (readBytes / totalBytes) * 100 : 0;
        const elapsed = Math.max(0.1, (performance.now() - startTime) / 1000);
        const speedBytesPerSec = readBytes / elapsed;
        const speedKBs = (speedBytesPerSec / 1024).toFixed(1);
        const eta = speedBytesPerSec > 0 ? formatEta((totalBytes - readBytes) / speedBytesPerSec) : "";

        setBackupProgress(
          pct,
          `Lendo ${formatBytes(readBytes)} / ${formatBytes(totalBytes)}`,
          `${pct.toFixed(1)}% · ${speedKBs} KB/s${eta ? ` · ${eta}` : ""}`
        );
        ui.svgScreenLine2.textContent = `${pct.toFixed(0)}% · ${speedKBs} KB/s`;
      },
    });

    const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
    const filename = buildBackupFilename(range.address, range.tag);
    const hash = await sha256Short(bytes);

    state.lastBackup = {
      filename,
      bytes,
      address: range.address,
      sha256: hash,
    };

    ui.backupResultName.textContent = filename;
    ui.backupResultStats.textContent = `${formatBytes(bytes.length)} · Offset ${addrHex} · SHA-256: ${hash}`;
    ui.backupResultCard.classList.remove("hidden");

    setBackupProgress(100, "Backup concluído e verificado (MD5 OK)!", `100% · ${elapsedSec}s`);
    setStatusPill("connected", "Backup Concluído");
    setBoardVisual("success", "BACKUP PRONTO!", `${formatBytes(bytes.length)} em ${elapsedSec}s`, 100);
    appendLog(
      `Backup concluído em ${elapsedSec}s! Arquivo: ${filename} (${formatBytes(bytes.length)}, SHA-256: ${hash})`,
      "ok"
    );

    triggerBinDownload(bytes, filename);
  } catch (err) {
    appendLog(`Erro durante o backup da Flash: ${err.message}`, "err");
    setStatusPill("error", "Erro no backup");
    setBoardVisual("error", "ERRO NO BACKUP", "Veja o log abaixo", 0);
    setBackupProgress(0, "Falha na leitura da Flash", "Erro");
  } finally {
    updateActionStates();
  }
}

/* ================= Serial Monitor ================= */

async function startMonitor() {
  try {
    let port = flasher.port || state.selectedPort;
    if (flasher.connected) {
      appendLog("Desconectando sessão de bootloader para abrir o Monitor Serial...", "info");
      await flasher.disconnect();
      updateActionStates();
    }
    if (!port) {
      port = await requestUsbPort();
      state.selectedPort = port;
    }

    ui.monitorOutput.textContent = "";
    const baudRate = Number(ui.selMonitorBaud.value) || 115200;

    await monitor.start(port, {
      baudRate,
      onData: (chunk) => {
        ui.monitorOutput.textContent += chunk;
        if (ui.monitorOutput.textContent.length > 120000) {
          ui.monitorOutput.textContent = ui.monitorOutput.textContent.slice(-90000);
        }
        if (ui.chkMonitorAutoScroll.checked) {
          ui.monitorOutput.scrollTop = ui.monitorOutput.scrollHeight;
        }
      },
      onError: (err) => {
        appendLog(`Monitor Serial desconectado: ${err.message}`, "warn");
      },
      onClose: () => {
        setMonitorUiActive(false);
      },
    });

    setMonitorUiActive(true);
    setStatusPill("connected", `Monitor · ${baudRate} bps`);
    setBoardVisual("connected", "MONITOR SERIAL", `${baudRate} bps ativo`, 0);
    appendLog(`Monitor Serial aberto em ${baudRate} bps.`, "ok");
  } catch (err) {
    appendLog(`Não foi possível abrir o Monitor Serial: ${err.message}`, "err");
    setMonitorUiActive(false);
  }
}

async function stopMonitor() {
  await monitor.stop();
  setMonitorUiActive(false);
  appendLog("Monitor Serial fechado.", "info");
  await refreshAuthorizedPorts();
}

function setMonitorUiActive(active) {
  ui.btnMonitorStart.classList.toggle("hidden", active);
  ui.btnMonitorStop.classList.toggle("hidden", !active);
  ui.btnMonitorReset.disabled = !active;
  ui.monitorInput.disabled = !active;
  ui.btnMonitorSend.disabled = !active;
}

/* ================= Event Wiring & Init ================= */

function setupTabsAndModes() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b.dataset.tab === target;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-content").forEach((sec) => {
        sec.classList.toggle("active", sec.id === `tab-${target}`);
      });
    });
  });

  document.querySelectorAll(".mode-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.activeMode = pill.dataset.mode;
      document.querySelectorAll(".mode-pill").forEach((p) => {
        p.classList.toggle("active", p.dataset.mode === state.activeMode);
      });
      document.querySelectorAll(".mode-section").forEach((sec) => {
        sec.classList.toggle("active", sec.id === `mode-${state.activeMode}`);
      });
      if (state.activeMode === "catalog" && state.catalogItems.length === 0) {
        loadCatalog();
      }
      updateActionStates();
    });
  });
}

function setupEventListeners() {
  // USB connect/disconnect
  ui.btnConnect.addEventListener("click", async () => {
    try {
      const port = await requestUsbPort();
      await connectToPort(port);
    } catch (err) {
      if (err.name !== "NotFoundError") {
        appendLog(`Erro ao selecionar porta USB: ${err.message}`, "err");
      }
    }
  });

  ui.btnQuickConnect.addEventListener("click", async () => {
    if (state.selectedPort) {
      await connectToPort(state.selectedPort);
    }
  });

  ui.btnDisconnect.addEventListener("click", disconnectPort);

  ui.btnResetBoard.addEventListener("click", async () => {
    appendLog("Enviando Hard Reset para a placa...", "info");
    await flasher.hardReset();
    appendLog("Comando de reset enviado.", "ok");
  });

  ui.btnEraseFlash.addEventListener("click", async () => {
    const confirmed = window.confirm(
      "Tem certeza que deseja APAGAR TODA A FLASH do LILYGO T-Embed? Isso removerá o firmware atual e todas as configurações salvas."
    );
    if (!confirmed) return;
    try {
      setStatusPill("flashing", "Apagando Flash...");
      setBoardVisual("flashing", "APAGANDO FLASH", "Aguarde...", 50);
      appendLog("Apagando toda a memória Flash (pode levar alguns segundos)...", "warn");
      await flasher.eraseFlash();
      appendLog("Flash apagada com sucesso!", "ok");
      setStatusPill("connected", "Flash Limpa");
      setBoardVisual("connected", "FLASH LIMPA", "Pronto para gravar", 0);
    } catch (err) {
      appendLog(`Erro ao apagar Flash: ${err.message}`, "err");
      setStatusPill("error", "Erro ao apagar");
      setBoardVisual("error", "ERRO AO APAGAR", "Veja o log", 0);
    } finally {
      updateActionStates();
    }
  });

  // Single file dropzone
  ui.dropZone.addEventListener("click", () => ui.singleFileInput.click());
  ui.dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ui.singleFileInput.click();
    }
  });
  ui.dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    ui.dropZone.classList.add("dragover");
  });
  ui.dropZone.addEventListener("dragleave", () => {
    ui.dropZone.classList.remove("dragover");
  });
  ui.dropZone.addEventListener("drop", async (e) => {
    e.preventDefault();
    ui.dropZone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) await handleSingleFile(file);
  });
  ui.singleFileInput.addEventListener("change", async () => {
    const file = ui.singleFileInput.files?.[0];
    if (file) await handleSingleFile(file);
  });
  ui.btnClearSingleFile.addEventListener("click", () => {
    state.singleFile = null;
    ui.singleFileInput.value = "";
    ui.singleFileCard.classList.add("hidden");
    ui.dropZone.classList.remove("hidden");
    ui.offsetSmartHint.classList.add("hidden");
    updateActionStates();
  });

  document.querySelectorAll(".preset-chip").forEach((chip) => {
    chip.addEventListener("click", () => setSingleOffset(chip.dataset.offset));
  });
  ui.singleOffsetInput.addEventListener("input", () => {
    const val = ui.singleOffsetInput.value.trim().toLowerCase();
    document.querySelectorAll(".preset-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.offset.toLowerCase() === val);
    });
    evaluateSingleFileHint();
    updateActionStates();
  });

  // Multi-partition controls
  ui.btnAddPartitionRow.addEventListener("click", () => addPartitionRow());
  ui.btnApplyS3Template.addEventListener("click", applyEsp32S3Template);

  // Catalog
  ui.btnReloadCatalog.addEventListener("click", loadCatalog);

  // Flash CTA
  ui.btnFlash.addEventListener("click", runFlash);

  // Backup controls
  document.querySelectorAll(".backup-preset-card").forEach((card) => {
    card.addEventListener("click", () => {
      state.backupPreset = card.dataset.backupPreset;
      document.querySelectorAll(".backup-preset-card").forEach((c) => {
        c.classList.toggle("active", c.dataset.backupPreset === state.backupPreset);
      });
      ui.backupCustomFields.classList.toggle("hidden", state.backupPreset !== "custom");
      updateActionStates();
    });
  });
  ui.backupAddrInput.addEventListener("input", updateActionStates);
  ui.backupSizeInput.addEventListener("input", updateActionStates);
  ui.backupSizeUnit.addEventListener("change", updateActionStates);
  ui.btnStartBackup.addEventListener("click", runBackup);
  ui.btnDownloadBackupAgain.addEventListener("click", () => {
    if (state.lastBackup) {
      triggerBinDownload(state.lastBackup.bytes, state.lastBackup.filename);
    }
  });
  ui.btnLoadBackupToFlasher.addEventListener("click", () => {
    if (!state.lastBackup) return;
    state.singleFile = {
      name: state.lastBackup.filename,
      bytes: state.lastBackup.bytes,
      sha256: state.lastBackup.sha256,
    };
    const hexAddr = `0x${state.lastBackup.address.toString(16)}`;
    ui.singleFileName.textContent = state.lastBackup.filename;
    ui.singleFileStats.textContent = `${formatBytes(state.lastBackup.bytes.length)} · SHA-256: ${state.lastBackup.sha256}`;
    ui.singleFileCard.classList.remove("hidden");
    ui.dropZone.classList.add("hidden");
    setSingleOffset(hexAddr);

    // Switch to Gravar Firmware > Arquivo Único
    document.querySelector('.tab-btn[data-tab="flash"]')?.click();
    document.querySelector('.mode-pill[data-mode="single"]')?.click();
    appendLog(`Backup "${state.lastBackup.filename}" carregado no gravador em ${hexAddr}.`, "ok");
  });

  // Monitor
  ui.btnMonitorStart.addEventListener("click", startMonitor);
  ui.btnMonitorStop.addEventListener("click", stopMonitor);
  ui.btnMonitorReset.addEventListener("click", async () => {
    try {
      await monitor.resetBoard();
      appendLog("Reset enviado pelo Monitor Serial.", "info");
    } catch (err) {
      appendLog(`Erro ao resetar: ${err.message}`, "warn");
    }
  });
  ui.btnMonitorClear.addEventListener("click", () => {
    ui.monitorOutput.textContent = "";
  });
  ui.monitorSendForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = ui.monitorInput.value;
    if (!text) return;
    const ending = ui.selLineEnding.value
      .replace("\\r", "\r")
      .replace("\\n", "\n");
    try {
      await monitor.send(text + ending);
      ui.monitorInput.value = "";
    } catch (err) {
      appendLog(`Erro ao enviar comando serial: ${err.message}`, "err");
    }
  });

  // Log console controls
  ui.btnClearLog.addEventListener("click", () => {
    ui.logOutput.innerHTML = "";
  });
  ui.btnCopyLog.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(ui.logOutput.innerText);
      ui.btnCopyLog.textContent = "Copiado!";
      setTimeout(() => (ui.btnCopyLog.textContent = "Copiar log"), 1500);
    } catch {
      appendLog("Não foi possível copiar automaticamente.", "warn");
    }
  });

  // Bootloader guide modal
  ui.btnBootGuide.addEventListener("click", () => ui.bootModal.showModal());
  ui.btnCloseBootModal.addEventListener("click", () => ui.bootModal.close());
  ui.bootModal.addEventListener("click", (e) => {
    if (e.target === ui.bootModal) ui.bootModal.close();
  });

  // Automatic USB plug/unplug events
  if ("serial" in navigator) {
    navigator.serial.addEventListener("connect", async (event) => {
      const desc = describePort(event.target);
      appendLog(`Dispositivo USB conectado ao notebook: ${desc.label} (${desc.vidPid})`, "ok");
      await refreshAuthorizedPorts();
    });

    navigator.serial.addEventListener("disconnect", async (event) => {
      const desc = describePort(event.target);
      appendLog(`Dispositivo USB removido: ${desc.label} (${desc.vidPid})`, "warn");
      if (flasher.connected && flasher.port === event.target) {
        await disconnectPort();
      }
      if (monitor.running && monitor.port === event.target) {
        await stopMonitor();
      }
      await refreshAuthorizedPorts();
    });
  }
}

async function init() {
  setupTabsAndModes();
  setupEventListeners();
  applyEsp32S3Template();

  if (!("serial" in navigator)) {
    ui.browserWarning.classList.remove("hidden");
    ui.btnConnect.disabled = true;
    ui.btnMonitorStart.disabled = true;
    setStatusPill("error", "Web Serial indisponível");
    setBoardVisual("error", "NAVEGADOR INCOMP.", "Use Chrome ou Edge", 0);
    appendLog("Web Serial API não suportada neste navegador ou contexto inseguro.", "err");
  } else {
    appendLog("Web Serial API pronta. Conecte seu LILYGO T-Embed via cabo USB-C de dados.", "info");
    await refreshAuthorizedPorts();
  }

  // Preload esptool-js module in background
  try {
    const lib = await loadEsptoolLib();
    ui.libVersionTag.textContent = `esptool-js v${lib.version}`;
    appendLog(`Biblioteca esptool-js v${lib.version} carregada e pronta.`, "ok");
  } catch (err) {
    ui.libVersionTag.textContent = "esptool-js offline";
    appendLog(err.message, "err");
  }

  updateActionStates();
}

init();
