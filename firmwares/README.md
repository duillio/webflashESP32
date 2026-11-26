# Catálogo Local de Firmwares

Coloque seus arquivos `.bin` nesta pasta e cadastre-os no arquivo `manifest.json` para que apareçam na aba **Catálogo Local** com gravação em 1 clique.

### Exemplo de `manifest.json`

```json
{
  "device": "LILYGO T-Embed (ESP32-S3)",
  "firmwares": [
    {
      "id": "factory-merged",
      "name": "Firmware Completo (Merged)",
      "version": "v1.0.0",
      "description": "Imagem completa pronta para gravar em 0x0 no LILYGO T-Embed.",
      "parts": [
        { "path": "tembed-merged.bin", "offset": "0x0" }
      ]
    },
    {
      "id": "meu-projeto-app",
      "name": "Meu Projeto Custom (App + Partições)",
      "version": "v2.1.0",
      "description": "Build gerado no PlatformIO/Arduino IDE para ESP32-S3.",
      "parts": [
        { "path": "bootloader.bin", "offset": "0x0" },
        { "path": "partitions.bin", "offset": "0x8000" },
        { "path": "firmware.bin", "offset": "0x10000" }
      ]
    }
  ]
}
```
