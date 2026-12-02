# Local Seeds — Isolamento de Acervos Legados (`ShowDeFisica-2025`)

Este diretório armazena acervos locais volumosos (como `ShowDeFisica-2025/`, ~1,2 GB) **fora de `/public/`** para impedir que sejam empacotados no repositório Git ou no bundle de deploy da Vercel.

- `/public/ShowDeFisica-2025/` e `/local-seeds/` estão ignorados no `.gitignore` (exceto este `README.md`) e no `.vercelignore`.
- Nunca mova diretórios de acervo bruto de volta para `/public/`.

## Política de Importação Segura (Whitelist Estrita)

Qualquer importador que enviar arquivos de `local-seeds/ShowDeFisica-2025/` para o Drive da Organização (Edge Storage / `user_files_index`) **DEVE** aplicar validação por **whitelist explícita de extensão + MIME type** e descartar diretórios de runtime/executáveis antes de qualquer upload.

### Extensões Permitidas (Whitelist)

| Categoria | Extensões Permitidas | Destino Canônico (`ORG_DRIVE_PATHS`) |
| :--- | :--- | :--- |
| **Áudio / Trilhas** | `.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a` | `3 - Comunicação/Banco de Músicas & Áudio` |
| **Vídeo** | `.mp4`, `.webm`, `.mov` | `3 - Comunicação/Vídeos/brutos` |
| **Imagens** | `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg` | `3 - Comunicação/Instagram` ou `3 - Comunicação/Posters & Panfletos` |
| **Documentos & Planilhas** | `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.md`, `.txt`, `.csv`, `.json` | `1 - Equipe`, `2 - Administração` ou `3 - Comunicação/Roteiros & Propostas` |

### Extensões e Diretórios Explicitamente Bloqueados (Rejeição Obrigatória)

O acervo legado `ShowDeFisica-2025` contém o executável Windows do programa **SoundShow** (Unity / MonoBleedingEdge). O importador deve **rejeitar sumariamente**:

- **Executáveis, bibliotecas e binários de runtime:** `.exe`, `.dll`, `.bank`, `.ress`, `.config`, `.assets`, `.resource`, `.msi`, `.bat`, `.cmd`, `.ps1`, `.sh`, `.so`, `.dylib`, `.ini`, `.ssp`, `.aspx`, `.map`.
- **Arquivos sem extensão** dentro de pastas de runtime (`SoundShow_Data/`, `MonoBleedingEdge/`, `Programa usado/`).
- **Caminhos inseguros:** qualquer caminho contendo `..`, symlinks, nomes iniciados por `.` ou arquivos acima do limite configurado para o tipo de mídia.

### Mapeamento Sugerido de Pastas Legadas → Taxonomia `ORG_DRIVE_PATHS`

| Pasta Legada (`local-seeds/ShowDeFisica-2025/`) | Pasta Canônica no Drive da Organização |
| :--- | :--- |
| `1- Equipe/` | `1 - Equipe/` |
| `2-Administração/` | `2 - Administração/` |
| `3 - Comunicação (aex)/Banco de Músicas/` *(apenas áudio da whitelist; ignorar `Programa usado/`)* | `3 - Comunicação/Banco de Músicas & Áudio/` |
| `3 - Comunicação (aex)/` *(demais documentos/artes da whitelist)* | `3 - Comunicação/` *(ou subpasta temática correspondente)* |
