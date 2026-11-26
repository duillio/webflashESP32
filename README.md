# ⚡ webflashESP32 — Atualizador de Firmware Web via USB

**Acesse a aplicação online (HTTPS / Web Serial):**  
👉 **[https://duillio.github.io/webflashESP32/](https://duillio.github.io/webflashESP32/)**

Aplicação web (sem instalação) para detectar **ESP32-S3** (como **LILYGO T-Embed** e **ESP32-S3-CAM N16R8**) conectado via USB no notebook, gravar firmwares `.bin`, realizar **backup completo da Flash** e abrir o **Monitor Serial** direto no navegador usando **Web Serial API** + **`esptool-js`**.

## Recursos
- **Detecção USB automática** para ESP32-S3 (`303A:1001`) e conversores USB-Serial (`CH340`, `CP210x`, `FTDI`), com reconhecimento automático ao plugar/desplugar após a primeira autorização.
- **Leitura de informações da placa:** modelo do chip, tamanho da Flash (ex.: 16 MB), endereço MAC e VID/PID USB.
- **3 modos de gravação:**
  1. **Arquivo Único (`.bin`)** — com presets para ESP32-S3 (`0x0` para firmware completo/merged e `0x10000` para apenas app) e validação inteligente.
  2. **Múltiplas Partições** — com template pronto para ESP32-S3 (`0x0` bootloader, `0x8000` partitions, `0xe000` boot_app0, `0x10000` firmware).
  3. **Catálogo Local** — coloque seus `.bin` em `firmwares/` e liste em `firmwares/manifest.json` para atualizar com 1 clique.
- **Backup da Flash (`.bin`)** — backup completo (ex.: 16 MB em `0x0`), rápido de Bootloader/Partições/NVS (`64 KB`) ou faixa personalizada, com verificação MD5, barra de progresso/ETA, download automático e botão para recarregar o backup direto no gravador para restaurar.
- **Monitor Serial embutido** para acompanhar os logs de boot e enviar comandos sem precisar de outro programa.

## Como usar online
1. Conecte seu ESP32-S3 ao notebook com um **cabo USB-C de dados**.
2. Abra **[https://duillio.github.io/webflashESP32/](https://duillio.github.io/webflashESP32/)** no **Google Chrome**, **Microsoft Edge** ou **Opera** (desktop).
3. Clique em **Detectar e Conectar USB**, selecione a porta do dispositivo e faça a gravação ou o backup.

## Como executar localmente no Windows (opcional)
1. Dê duplo clique em **`iniciar.bat`** (ou execute `powershell -ExecutionPolicy Bypass -File .\server.ps1`).
2. A aplicação abrirá em `http://localhost:8080/` sem precisar de Node.js ou Python.

## Modo Bootloader Manual
- **LILYGO T-Embed:** segure o **botão central do encoder** (`GPIO0`), pressione e solte **`RST`** na parte traseira da placa, solte o encoder e clique em **Detectar e Conectar USB**.
- **ESP32-S3-CAM / DevKits:** segure **`BOOT`**, pressione e solte **`RST`**, solte **`BOOT`** e clique em **Detectar e Conectar USB**.
