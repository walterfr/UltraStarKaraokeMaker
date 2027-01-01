# USKMaker — UltraStar Karaoke Maker

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.23325582.svg)](https://doi.org/10.5281/zenodo.23325582)
[![Release](https://img.shields.io/github/v/release/walterfr/UltraStarKaraokeMaker?color=blue)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-brightgreen)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![WinGet](https://img.shields.io/badge/winget-walterfr.USKMaker-blue)](https://github.com/microsoft/winget-pkgs/tree/master/manifests/w/walterfr/USKMaker)
[![Microsoft Store](https://img.shields.io/badge/Microsoft_Store-USKMaker-0078D4?logo=microsoft-store&logoColor=white)](https://apps.microsoft.com/detail/9PM26VDJM55R)
[![itch.io](https://img.shields.io/badge/itch.io-USKMaker-FA5C5C?logo=itchdotio&logoColor=white)](https://walterfr.itch.io/uskmaker)
[![Pacstall](https://img.shields.io/badge/pacstall-uskmaker--deb-blue?logo=gnu-bash&logoColor=white)](https://pacstall.dev)
[![deb-get](https://img.shields.io/badge/deb--get-uskmaker-orange?logo=ubuntu&logoColor=white)](https://github.com/wimpysworld/deb-get)
[![Snap Store](https://img.shields.io/snapcraft/v/uskmaker/latest/stable?logo=snapcraft&label=snap)](https://snapcraft.io/uskmaker)
[![AppImage](https://img.shields.io/badge/AppImage-x86__64%20(OTA)-2c9784?logo=linux&logoColor=white)](https://github.com/walterfr/UltraStarKaraokeMaker/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/walterfr/UltraStarKaraokeMaker/total?color=success&label=downloads)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![Stars](https://img.shields.io/github/stars/walterfr/UltraStarKaraokeMaker?style=flat&logo=github)](https://github.com/walterfr/UltraStarKaraokeMaker/stargazers)
[![Last Commit](https://img.shields.io/github/last-commit/walterfr/UltraStarKaraokeMaker?logo=git&logoColor=white)](https://github.com/walterfr/UltraStarKaraokeMaker/commits/main)
[![Build Windows](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-windows.yml/badge.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-windows.yml)
[![Build Linux](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-linux.yml/badge.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/actions/workflows/build-linux.yml)

[![Exports](https://img.shields.io/badge/exports-UltraStar%20%7C%20YARG%20%7C%20MIDI%20%7C%20MP4-8a2be2)](https://github.com/walterfr/UltraStarKaraokeMaker/releases)
[![AI](https://img.shields.io/badge/AI-100%25%20Local%20(CUDA%20%7C%20ROCm)-76b900)](https://github.com/walterfr/UltraStarKaraokeMaker)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8D8?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-core-DEA584?logo=rust&logoColor=black)
![React](https://img.shields.io/badge/React_19-TypeScript-61DAFB?logo=react&logoColor=black)
![PyTorch](https://img.shields.io/badge/PyTorch-Demucs_%7C_WhisperX-EE4C2C?logo=pytorch&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-audio_%2F_video-007808?logo=ffmpeg&logoColor=white)
[![Co-created with AI](https://img.shields.io/badge/Created_by-Human_%2B_AI-6e56cf?logo=sparkles&logoColor=white)](https://madebyhuman.iamjarl.com)
[![PrideVer](https://img.shields.io/badge/versioning-PrideVer%200.3.0-ff69b4)](https://pridever.org/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/walterfr/UltraStarKaraokeMaker/pulls)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/walterfr)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-apoiar-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/walterfr)

**🇬🇧 [English version](README.en.md)**

Gerador de pacotes de karaokê **UltraStar** a partir de um link do YouTube ou de um arquivo de áudio local, com sincronização de letra, extração de pitch, detecção de BPM e metadados (capa, ano, gênero) automáticos.

O diferencial em relação a ferramentas como o UltraSinger é que o USKMaker parte da **letra que o usuário já fornece**. O problema passa a ser de *forced alignment* (alinhar uma letra conhecida ao áudio), não de transcrição do zero — o que resulta em sincronização bem mais precisa, especialmente em português.

Todo o processamento é **local**: não depende de APIs pagas nem envia áudio para serviços externos. As únicas consultas de rede são a bancos abertos e gratuitos (MusicBrainz/Cover Art Archive, iTunes, Deezer e — opcionalmente, com token pessoal — Discogs) para enriquecer metadados, e o download do YouTube quando solicitado.

## Como funciona

O pipeline tem seis etapas:

1. **Obter áudio** — baixa do YouTube (via `yt-dlp`) ou normaliza um arquivo local para WAV. Opcionalmente baixa também o vídeo, para fundo animado no jogo.
2. **Separação vocal** — isola voz e instrumental com Demucs (`htdemucs`).
3. **Detecção de BPM** — estima o andamento com librosa.
4. **Alinhamento letra-áudio** — alinhamento acústico global direto (CTC / MMS / wav2vec2): a letra fornecida inteira é alinhada contra a faixa vocal em uma única passagem rápida, garantindo a ordem exata das frases (com modelos acústicos dedicados por idioma, como wav2vec2 sueco). Linhas com baixa confiança são sinalizadas para conferência, e o alinhamento clássico via WhisperX + âncoras acústicas/fuzzy atua automaticamente como fallback caso a confiança geral seja baixa. Quando a letra vem sincronizada do **LRCLIB** (`.lrc`) ou de arquivo aprovado, os tempos de início de linha entram como âncoras fixas. Letras em alfabetos não latinos mantêm o alinhamento via WhisperX automaticamente.
5. **Metadados** — busca capa, ano e gênero em cascata, cada fonte preenchendo só o que ainda falta: tags embutidas no arquivo → MusicBrainz + Cover Art Archive (priorizando álbuns originais de estúdio sobre coletâneas) → iTunes (capa 600x600, ano e gênero) → Deezer (capa 1000px) → Last.fm (capa e gênero; opcional: defina `LASTFM_API_KEY` com uma [chave gratuita](https://www.last.fm/api/account/create)) → Discogs (opcional: defina `DISCOGS_TOKEN` com um [token pessoal gratuito](https://www.discogs.com/settings/developers)). As fontes opcionais são puladas quando a variável correspondente não existe. Para a **imagem de fundo** (`#BACKGROUND`, 16:9): se `FANARTTV_API_KEY` estiver definida (chave pessoal gratuita em [fanart.tv](https://fanart.tv/get-an-api-key/)), busca um *artist background* real; sem a chave ou sem arte, o fundo reaproveita a capa como `[BG].jpg` — assim todo pacote com capa tem `#BACKGROUND`.
6. **Montagem** — extrai o pitch por sílaba (SwiftF0 em janelas otimizadas), separa sílabas com regras específicas do idioma (português, inglês, sueco via pyphen), posiciona as sílabas exatamente onde cada fonema foi cantado, calibra notas sustentadas acompanhando a voz, marca automaticamente as notas mais longas como **douradas** (`*`, bônus de pontuação, ~5% das notas — padrão calibrado em charts feitos à mão) e monta o arquivo `.txt` no formato UltraStar, com áudio convertido para `.ogg` ou `.mp3`.

## Stack

- **Interface**: Tauri v2 + React 19 + TypeScript + Vite — em português, inglês e polonês (detecta o idioma do sistema e pode ser trocada a qualquer momento no cabeçalho)
- **Núcleo de escrita do formato**: Rust (`rust-core`, crate `uskmaker_core`)
- **Pipeline de IA**: Python (sidecar), com MMS_FA (torchaudio), WhisperX, Demucs, Mel-Band RoFormer, librosa, SwiftF0 e pyphen
- **Arquitetura**: o frontend chama o Rust (Tauri), que invoca o sidecar Python; o Python exporta um JSON intermediário (`song_data.json`) e o Rust é quem escreve o `.txt` final a partir dele.

## Requisitos

**Para usar** (instalador, lojas, `.deb`/`.rpm`/AppImage): Windows 10/11 ou Linux x86_64, internet na primeira vez e espaço em disco folgado (medido numa instalação com GPU NVIDIA: o ambiente de IA ocupa ~8 GB, e os modelos baixados no primeiro uso somam mais alguns GB). GPU é opcional, mas muito recomendada (ver abaixo). **Python, ffmpeg, Node.js e Rust não precisam ser instalados**: o botão "Configurar ambiente de IA" baixa o que falta.

**Para desenvolver** (Opção B):

- **Python 3.12** (testado com 3.12.10)
- **GPU NVIDIA com CUDA** — desenvolvido e testado numa RTX 4060 (8 GB VRAM). GPUs AMD também funcionam, via ROCm: no Linux (testado numa RX 7800 XT) e no Windows com Radeon RX 6000/7000/9000, pelos builds noturnos da AMD (testado numa RX 6800 XT). Roda em CPU, mas a separação vocal e o alinhamento ficam bem mais lentos.
- **Node.js** e **Rust** (toolchain estável), para a parte Tauri.
- **ffmpeg** com suporte a `libvorbis` (para gerar `.ogg`). Pelo instalador do Windows (Opção A) ele é **baixado automaticamente** pelo `setup-sidecar.ps1`; no Linux ele vem da distribuição (o `.deb`/`.rpm` já o instalam); no modo desenvolvimento, tenha-o no PATH.

## Instalação

### Opção A (Windows) — Microsoft Store, WinGet ou Instalador (recomendado para uso)

Instale direto pela **[Microsoft Store](https://apps.microsoft.com/detail/9PM26VDJM55R)** ou pelo terminal via **Windows Package Manager (WinGet)**:

```powershell
winget install walterfr.USKMaker
```

Ou baixe o instalador manualmente:

1. Baixe o instalador (`USKMaker_x.y.z_x64-setup.exe`) na página de [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases) e instale normalmente.
2. Abra o USKMaker e clique em **"Configurar ambiente de IA"**. Ele baixa o Python 3.12 (via `uv`), um ffmpeg embutido (com libvorbis) e as bibliotecas de IA automaticamente, com progresso ao vivo (de 10 min a 1 h na primeira vez, conforme a conexão; baixa vários GB, só o PyTorch para GPU NVIDIA tem ~2,7 GB; requer internet).
3. Pronto, é só usar. Na primeira música, os modelos de IA são baixados automaticamente (alguns GB, só na primeira vez; a etapa pode parecer parada enquanto baixa).

Requisitos: Windows 10/11 e (opcional, mas muito recomendado) GPU NVIDIA — sem ela o processamento roda em CPU, ~10 min por música. **Python e ffmpeg não precisam ser instalados à mão** — o botão cuida disso.

> **Usuários avançados (setup manual):** o botão não é obrigatório. Você pode configurar o ambiente você mesmo de duas formas: (a) rodar o `setup-sidecar.ps1` da pasta de instalação diretamente (clique-direito → "Executar com PowerShell" — faz o mesmo que o botão, pelo terminal); ou (b) montar tudo à mão com o seu próprio Python, como na **Opção B** abaixo (crie o venv em `%LOCALAPPDATA%\USKMaker\venv`). O app também respeita um `ffmpeg` já presente no PATH e um venv que você tenha criado manualmente.

### Opção A (Linux) — .deb, .rpm ou AppImage

1. Baixe o pacote da sua distribuição na página de [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases):
   - **Debian / Ubuntu / Mint:** `sudo apt install ./USKMaker_x.y.z_amd64.deb`
   - **Pacstall (Ubuntu / Debian):** `pacstall -I uskmaker-deb`
   - **deb-get (Ubuntu / Debian):** `deb-get install uskmaker`
   - **Snap Store:** `sudo snap install uskmaker`
   - **Fedora / openSUSE:** `sudo dnf install ./USKMaker-x.y.z-1.x86_64.rpm`
   - **Qualquer distribuição:** o `.AppImage` — `chmod +x USKMaker_x.y.z_amd64.AppImage` e execute.
2. Instale um compilador C e o ffmpeg, se ainda não tiver (o `.deb`/`.rpm` já trazem o ffmpeg). O compilador monta uma das bibliotecas de IA durante o setup.
   - Fedora: `sudo dnf install gcc ffmpeg-free` (o `ffmpeg-free` do próprio Fedora basta — ele tem libvorbis)
   - Debian/Ubuntu: `sudo apt install build-essential ffmpeg`
   - Arch: `sudo pacman -S base-devel ffmpeg`
3. Abra o USKMaker e clique em **"Configurar ambiente de IA"**, como no Windows. Ele roda o `setup-sidecar.sh`, que baixa o Python 3.12 (via `uv`) e as bibliotecas de IA em `~/.local/share/USKMaker` — nada é instalado no sistema e ele nunca pede `sudo`. Ele escolhe o PyTorch da sua GPU: CUDA na NVIDIA, ROCm na AMD (exige `/dev/kfd`, ou seja, o driver amdgpu), CPU nos demais casos.

O script confere o compilador e o ffmpeg antes de tudo e, se faltar algum, mostra o comando de instalação da sua distribuição. Para rodá-lo num terminal em vez do botão: `bash /usr/lib/USKMaker/_up_/scripts/setup-sidecar.sh` (`.deb`/`.rpm`), ou `bash scripts/setup-sidecar.sh` a partir do repositório.

### macOS (Apple Silicon)

A partir da próxima release após a `v2.18.0`, um `.dmg` para Apple Silicon (`arm64`) será anexado ao GitHub Releases (Macs com Intel não são suportados). Como o pacote não é assinado com conta Apple Developer, o Gatekeeper bloqueia na primeira abertura — depois de arrastar o app para `Aplicativos`, rode uma vez no Terminal:

```bash
brew install ffmpeg-full
xattr -cr /Applications/USKMaker.app
```

Para compilar a partir do código (testado num MacBook Air M4, 16 GB):

```bash
xcode-select --install          # compilador, se ainda não tiver
brew install node rust ffmpeg-full
git clone https://github.com/walterfr/UltraStarKaraokeMaker.git
cd UltraStarKaraokeMaker
bash scripts/setup-sidecar.sh   # o mesmo que o botão "Configurar ambiente de IA"
npm ci
npx tauri build --bundles app   # src-tauri/target/release/bundle/macos/USKMaker.app
```

O `ffmpeg-full` é necessário porque o `ffmpeg` comum do Homebrew não tem `libvorbis`. A separação vocal (Demucs) roda na GPU da Apple via Metal (MPS) e volta para a CPU se falhar; `USKMAKER_NO_MPS=1` desliga. Todo o resto roda na CPU. **Verificação pendente no macOS:** microfone e teclado MIDI.

### Opção B — Ambiente de desenvolvimento

#### 1. Sidecar Python

```powershell
cd python-sidecar
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install torch torchaudio torchvision --index-url https://download.pytorch.org/whl/cu126
pip install -r requirements.txt
python -c "import torch; print('CUDA:', torch.cuda.is_available())"
```

Se `CUDA` retornar `False`, revise o driver/versão CUDA antes de continuar (o pipeline foi pensado para rodar em GPU).

> **Nota:** o WhisperX baixa modelos na primeira execução e pode pedir um token do Hugging Face. Configure-o via variável de ambiente `HF_TOKEN` ou pelo login do `huggingface-cli`. **Nunca** coloque o token dentro do código.

No Linux os passos são os mesmos, com `python3.12 -m venv venv` e `source venv/bin/activate`; escolha o índice do PyTorch da sua GPU — `cu126` para NVIDIA, `rocm6.4` para AMD, `cpu` sem GPU.

#### 2. App Tauri

```powershell
npm install
npm run tauri dev
```

## Uso

### Início rápido

1. **Escolha a fonte** nas abas **Link do YouTube** ou **Arquivo local**.
2. Preencha **Título** e **Artista** e confira o **Idioma da música**.
3. Cole a **Letra da música** — **uma linha por frase cantada** — ou clique em **Buscar letra (LRCLIB)** para preencher pelo título + artista.
4. Escolha a **Pasta de saída**: o pacote é criado numa subpasta `Artista - Título` (padrão das coleções UltraStar; aponte para a pasta `Songs` do jogo e pronto).
5. Clique em **Gerar pacote UltraStar**. Ao terminar, abra **Revisar alinhamento** para conferir e corrigir o que precisar.

### Opções e casos especiais

Referência dos campos que não são obrigatórios no fluxo mínimo. Os rótulos são os da interface.

- **Baixar videoclipe do YouTube para o fundo** (arquivo local): baixa um videoclipe **só para o fundo** (`#VIDEO`) — o áudio do pacote continua sendo o seu arquivo (útil para coleções ripadas de CD, com qualidade melhor que a do YouTube). Informe o link do clipe ou deixe em branco para busca automática por artista + título; se nenhum vídeo for encontrado, o pacote sai só com a capa.
- **Vídeo local:** se o arquivo local já for um **vídeo** (mp4, mkv, webm, mov), ele mesmo vira o `#VIDEO` do pacote, copiado como está, e nada é baixado (mp3/m4a/flac com capa embutida continuam sendo só áudio).
- **Título, artista e idioma:** o app confere a letra offline e avisa se o texto parecer de outro idioma, com botão para trocar com 1 clique. No modo arquivo local, título e artista são **pré-preenchidos automaticamente a partir das tags do arquivo** — só os campos que você ainda não digitou; confira antes de gerar.
- **BPM manual (opcional):** em branco, o BPM é detectado automaticamente, e a detecção corrige o erro comum de "meio/dobro" do andamento. Se você preencher, o valor entra no pacote exatamente como digitado.
- **Letra:** repita refrões por extenso, tantas vezes quantas forem cantados (não use "(2x)"); caso contrário, as repetições ficam sem notas. Quando a letra vem sincronizada do LRCLIB, os tempos das linhas ainda ajudam o alinhamento.
- **Dueto (duas vozes):** marque **Dueto (duas vozes)** e, na letra, comece as linhas de cada cantor com uma tag — `P1:`, `P2:` ou `P1&P2:` (quando cantam juntos). Uma linha sem tag continua com o cantor da anterior. O pacote sai no formato de dueto da comunidade: headers `#P1`/`#P2` (nomes derivados do artista, ex.: "Elton John & Kiki Dee") e corpo em dois blocos `P1`/`P2`.
- **Formato do áudio:** escolha entre **OGG** (padrão) e **MP3**.
- **Resolução máx. do vídeo:** limita o vídeo baixado (padrão **1080p** para evitar arquivos desnecessariamente pesados).
- **Manter as vozes de apoio:** isola apenas o vocal principal e preserva coros e harmonias no áudio instrumental (requer **Só o instrumental (sem voz-guia)** ativo).
- **A entrada já é só a voz:** para a cappella ou faixa de voz exportada de um projeto, pula a separação da voz (`--skip-separation` na CLI). Vale só para a música atual; o instrumental vira silêncio, então backtrack, backing vocals e faixas separadas são ignorados.
- **Cookies do YouTube** (em **Avançado**): para vídeos restritos que exigem login ("Sign in to confirm you're not a bot"), ative a opção e aponte o navegador em que você está logado.
- **Fila:** para processar várias músicas de uma vez, use **+ Adicionar à fila** e depois **Gerar fila (n)**: elas são processadas em série sem reabrir o app, com os modelos de IA já carregados (da 2ª música em diante o alinhamento é bem mais rápido).
- **Só o essencial (apaga .lrc/.log/.json) ⚠:** ao fim da fila, apaga os arquivos auxiliares de cada pasta — o pacote fica enxuto e continua revisável: ao abrir o `.txt` na Revisão, o USKMaker recria o `song_data.json` (sem as cores de confiança do alinhamento, que só a geração mede). Fica em **Avançado**.
- **Pacote resultante:** contém o `.txt` UltraStar, o áudio `.ogg`/`.mp3`, a capa `[CO].jpg` (quando encontrada) e, se solicitado, o vídeo `.mp4`. Pode ser carregado no UltraStar Deluxe, UltraStar Play ou Vocaluxe.
- **Gerar vídeo de karaokê (.mp4):** gera também um `Artista - Título (Karaoke).mp4` — a letra preenchendo sílaba a sílaba por cima do fundo, exatamente no tempo que o alinhamento já mediu. Toca em qualquer TV, celular ou pendrive, sem o jogo instalado. O fundo é o vídeo do pacote (quando há), senão a arte de fundo ou a capa; o áudio é o mesmo do pacote, então **Só o instrumental (sem voz-guia)** e transposição valem automaticamente. A renderização roda por último e não é fatal: se falhar, o pacote UltraStar continua completo. O arquivo de legenda usado fica na pasta como `_karaoke_subs.ass`, então dá para mexer no visual e re-renderizar em segundos pela tela de revisão sem rodar a IA de novo.
- **Revisar alinhamento** (ao final da geração, ou em "Revisar um pacote já gerado..." na tela inicial):
  - Ouça a música (mix completo ou só o vocal isolado).
  - Arraste notas no tempo/pitch, divida sílabas, ajuste quebras de frase e altere o GAP global.
  - Referência de tom via **piano roll** e edição de notas em lote (Normal, Golden, Freestyle, Rap).
  - **🎤 Cantar junto:** ligue o microfone (atalho `M`) para desenhar sua voz em tempo real sobre as notas e testar a afinação na hora.
  - **🎹 Teclado MIDI e piano na tela:** toque a melodia por cima da música num teclado MIDI ou no piano embaixo do editor (clique ou arraste). Com **⏺ Gravar** (atalho `R`) cada nota fica com o pitch da tecla segurada durante ela; **🥁 Clique** (atalho `T`) liga um metrônomo.
  - **Edição estilo DAW:** **✂ Dividir** (atalho `S`) corta uma nota em duas, e a 2ª parte vira `~`, a mesma palavra em outro pitch; `Ctrl+E` divide no playhead; `Ctrl+C`/`Ctrl+X`/`Ctrl+V` copiam, recortam e colam no playhead; `Ctrl+D` duplica (numa nota só, continua a palavra com `~`).
  - Salve com segurança: alterações nunca são perdidas em caso de erro, e gerar novamente cria backup `.bak` automático.

### Dicas para outros idiomas (Japonês, Chinês, etc.)

- **Idiomas sem espaços (*scriptio continua*)**: o USKMaker agrupa palavras e notas por espaços (` `). Para músicas em japonês (Kanji/Kana) ou chinês, prefira colar a letra em **Romaji / Pinyin** com espaçamento normal entre palavras. Se colar em caracteres originais, separe manualmente as palavras/morae por espaço (*wakachigaki*), caso contrário cada verso vira uma única palavra e nota gigante.
- **Primeiro download de modelo acústico**: alfabetos não latinos acionam modelos acústicos dedicados do WhisperX (ex.: ~1,26 GB para japonês). Na primeira vez em que um idioma desses for executado, o download ocorre em segundo plano na etapa *"Alinhar letras com o áudio"* e pode parecer congelado por alguns minutos dependendo da sua conexão; nas músicas seguintes o modelo já fica em cache no disco.

## Problemas comuns

- **A primeira música parece parada numa etapa:** na primeira vez os modelos de IA são baixados (alguns GB). Acompanhe o log; das próximas vezes não baixa de novo.
- **Cabeçalho mostra "⚠ GPU … rodando em CPU":** o PyTorch instalado não enxerga a placa. Clique em **Atualizar ferramentas de IA** (refaz o ambiente com o PyTorch da sua GPU) e confira o driver.
- **YouTube pede login ("Sign in to confirm you're not a bot"):** em **Avançado › Cookies do YouTube**, escolha o navegador em que você está logado no YouTube.
- **Refrão sem notas ou letra "espremida":** a letra precisa ter cada repetição por extenso; "(2x)" e "[Refrão]" não são expandidos (o app avisa ao colar). Um `.lrc` de outra versão da música (ao vivo, remix) também desalinha: o app compara a duração e avisa.
- **Linhas fora do tempo no resultado:** use **Revisar alinhamento** e as teclas `L` (próxima linha a revisar), `H` (ancorar o início da linha no cursor) e **Realinhar com âncoras**; gerar de novo também pode ajudar, porque a separação da voz varia um pouco a cada vez.
- **Linux: o setup para pedindo compilador ou ffmpeg:** instale o que ele indicar (ver Opção A Linux) e clique de novo.

## Estado do projeto

Funcional de ponta a ponta pela interface gráfica. Todas as etapas de escopo estão concluídas:

- **Pipeline Python** — geração de pacotes jogáveis validada com músicas reais.
- **Núcleo em Rust** — escrita do `.txt` com saída idêntica à do protótipo Python, coberta por testes.
- **Integração Tauri + UI** — fluxo completo pela interface: checagem de ambiente na abertura (IA/ffmpeg/GPU), validação da letra em tempo real (detecta "(2x)", "[Refrão]", timestamps .lrc antes de gastar GPU), lista de etapas com estado e duração típica, botão de cancelar que encerra a árvore de processos, log técnico colapsado e resultado com capa, metadados e contagem de notas por confiança. Preferências e janela persistem entre sessões.
- **Metadados e vídeo** — título/artista pré-preenchidos das tags do arquivo; capa/ano/gênero automáticos (fonte local e rede); imagem de fundo `#BACKGROUND` (fanart.tv opcional, com fallback da capa) e vídeo do YouTube opcional no pacote.
- **Distribuição** — instalador NSIS no Windows, `.deb`/`.rpm`/AppImage no Linux, mais o setup assistido do ambiente de IA (`setup-sidecar.ps1` / `setup-sidecar.sh`).
- **Revisão manual** — editor estilo Yass integrado: timeline com waveform, playback (mix ou só vocal), ajuste de notas por arrastar/teclado, quebras de frase, GAP global e undo/redo; salvar regrava o `song_data.json` e regenera o `.txt` pelo núcleo Rust.

## Apoie o projeto

O USKMaker é gratuito e de código aberto. Se ele te ajudou, considere apoiar pelo [GitHub Sponsors](https://github.com/sponsors/walterfr), pelo [Ko-fi](https://ko-fi.com/walterfr) ou pelo [Buy Me a Coffee](https://buymeacoffee.com/walterfr).

Pix e transferências em dólar ou euro (Wise): [walterfr.com.br/apoie](https://walterfr.com.br/apoie)

## Histórico de versões

O que mudou em cada versão está no [CHANGELOG](CHANGELOG.md). Os instaladores ficam em [Releases](https://github.com/walterfr/UltraStarKaraokeMaker/releases).

## Licença

MIT. Veja o arquivo [LICENSE](LICENSE).

> **Nota sobre modelos de terceiros:** o código-fonte do USKMaker é licenciado sob a licença MIT. O modelo acústico padrão de alinhamento forçado (`torchaudio.pipelines.MMS_FA`, da Meta AI), baixado localmente em tempo de execução, possui pesos licenciados sob **[CC-BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)** (uso não comercial). Para uso comercial, utilize o alinhador alternativo via `--aligner whisper` (só na linha de comando; o app sempre usa o MMS_FA como alinhador principal).

## Agradecimentos e Comunidade

Um agradecimento especial a todos que contribuíram diretamente com código, testes, relatórios de bugs, ideias e suporte financeiro para tornar o USKMaker uma realidade!

- **Contribuidores e Comunidade no GitHub**: [@osklu002](https://github.com/osklu002), [@DJ-Joel](https://github.com/DJ-Joel), [@Alejololer](https://github.com/Alejololer), [@angelrdgzrivero](https://github.com/angelrdgzrivero), [@mur1nu](https://github.com/mur1nu) e todos que abriram issues e deram estrelas ao repositório.
- **Apoiadores e Doadores**: Gratidão a todos que enviaram apoio via GitHub Sponsors, Ko-fi, Buy Me a Coffee e Pix. O suporte de vocês mantém o projeto ativo, independente e em constante evolução.

## Créditos

Apoia-se em: [WhisperX](https://github.com/m-bain/whisperx), [Demucs](https://github.com/facebookresearch/demucs), [librosa](https://librosa.org/), [SwiftF0](https://github.com/lars76/swift-f0), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [Tauri](https://tauri.app/), [MusicBrainz](https://musicbrainz.org/), [Cover Art Archive](https://coverartarchive.org/), [iTunes Search API](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/), [Deezer API](https://developers.deezer.com/api), [Last.fm](https://www.last.fm/api) e [Discogs](https://www.discogs.com/developers). Inspiração de fluxo: [UltraSinger](https://github.com/rakuri255/UltraSinger).

Ideias do UltraSinger (MIT, de [rakuri255](https://github.com/rakuri255)) reimplementadas aqui, sem reaproveitar código: números da letra alinhados pelo que se canta (PR #188), `#GAP` em 10 ms (issue #29), a calibragem do melisma (motivada pela issue #233), a faixa de 65–1050 Hz no pitch (PR #334), o aviso de idioma por votação (PR #332), a detecção de vídeo ignorando a capa embutida (PR #330) e a opção de entrada já só com voz (PR #295).

As melhorias da v2.6.0 (preferência por H.264/avc1 no `yt-dlp`, remoção de emojis dos títulos de vídeo, limpeza de `- Topic`/`VEVO` no nome do canal e publicação no itch.io) foram inspiradas no [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT), de [vicsaizo](https://github.com/vicsaizo).

---

Made with ♥ in Fortaleza-CE, Brazil by [@prof.walterfr](https://www.instagram.com/prof.walterfr)
