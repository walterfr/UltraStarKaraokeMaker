# Changelog

Todas as mudanças relevantes do USKMaker. *(English: [CHANGELOG.en.md](CHANGELOG.en.md))*

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota o [Pride Versioning 0.3.0](https://pridever.org/) (`PROUD.DEFAULT.SHAME`).

## [Unreleased]

### Alterado

- **Vídeo de karaokê (`.mp4`)**: usa `scale` com `force_original_aspect_ratio=decrease` + `pad` escuro (`#0D1220`) para exibir fundos quadrados/verticais inteiros sem zoom nem cortes, e alterna as frases em dois slots fixos de mesmo tamanho e cor (branco → âmbar) sem prévia cinza nem saltos.

## [2.20.0] - 2026-12-30

Sete contribuições de @Gacek56: cópias de segurança na Revisão, capa anterior guardada, música de volta ao formulário, prévia da atualização das ferramentas de IA, marcas na letra, vídeo do link da música e instalador em polonês.

### Adicionado

- **Cópias de segurança datadas** na Revisão: o 1º Salvar depois de abrir guarda o `.txt` e o `song_data.json` anteriores com a data no nome (`.bak`, que o jogo ignora), e o botão **Cópias...** lista e restaura qualquer uma (a versão atual vira outra cópia, então dá para desfazer). Gerar de novo também guarda cópia datada, em vez de sobrescrever a única. Contribuição de @Gacek56 (#76).
- **Capa e fundo anteriores ficam na pasta** com a data no nome quando outra imagem os substitui; trocar várias vezes na mesma janela não deixa cópias. Contribuição de @Gacek56 (#81).
- Quando a geração da música digitada falha ou é cancelada, ela **volta ao formulário** para corrigir e tentar de novo (se outra música ainda não foi digitada). Contribuição de @Gacek56 (#79).
- **Atualizar ferramentas de IA** mostra antes o que vai mudar (versão atual → nova de cada pacote, sem instalar nada) e, no fim, o que de fato mudou. Quando tudo já está em dia, **Reinstalar mesmo assim** continua rodando o setup, que também repara arquivos que faltam. Contribuição de @Gacek56 (#80).
- **Títulos de seção e idiomas na letra**: linhas como `[Refrão]` são ignoradas, e tags como `[EN]` indicam trechos em outro idioma (divisão em sílabas, números e romanização; o alinhador segue no idioma da música). Contribuição de @Gacek56 (#75).
- **Baixar o que falta** usa o vídeo do link da própria música; sem link, mostra até cinco vídeos para escolher, os de duração mais próxima primeiro. Contribuição de @Gacek56 (#82).
- **Instalador do Windows em polonês e com escolha do idioma** na primeira janela (inglês quando o Windows não está em nenhum dos três); o programa abre no idioma escolhido. Atualizações não param nessa janela. Contribuição de @Gacek56 (#83).

## [2.19.0] - 2026-12-30

Quatro contribuições de @Gacek56: testar a música no UltraStar Deluxe, quadro do vídeo como capa ou fundo, curva da voz na Revisão e as preposições do polonês.

### Adicionado

- **Testar no UltraStar**, na fila e na Revisão: abre o UltraStar Deluxe instalado direto na música e o fecha no fim, usando a opção `-song` do próprio jogo (versão 2026.12.1 ou mais nova). O jogo é procurado nas pastas comuns; dá para escolher outro em **Opções > Avançado**. Na Revisão, alterações pendentes são salvas antes, com confirmação. Contribuição de @Gacek56 (#69).
- **Quadro do vídeo** na janela de capa: escolha um momento do vídeo do pacote para a capa (quadrado móvel) ou o fundo (quadro inteiro). Contribuição de @Gacek56 (#71).
- **Curva da voz** na Revisão: a altura medida do canto aparece por baixo das notas e mostra onde uma nota não bate com a voz. Contribuição de @Gacek56 (#72).
- **Polonês**: "w" e "z" entram na 1ª nota da palavra seguinte ("w do-mu"), porque não têm vogal e não são sílaba. Contribuição de @Gacek56 (#70).

## [2.18.1] - 2026-12-30

Correção para o Windows: ambiente de IA criado antes da v2.15.2 agora é detectado e reparado pelo setup.

### Corrigido

- **Windows: ambiente de IA sem as DLLs do Visual C++ não aparece mais como pronto.** Um ambiente criado antes da v2.15.2 passava na checagem de abertura e só quebrava na geração (`libtorchaudio.pyd (or one of its dependencies)`). Agora a abertura confere `vcomp140.dll`, `msvcp140.dll` e `msvcp140_1.dll` e, faltando alguma, pede para rodar o setup de novo, que as instala.

## [2.18.0] - 2026-12-29

Suporte ao macOS (Apple Silicon), interface em polonês, janela para escolher capas e melhorias na busca de letras e links do YouTube.

### Adicionado

- **Baixar capa** na fila, na Revisão e no painel de pacote: escolha uma imagem do YouTube, iTunes ou Deezer, cole um link ou use um arquivo. Ela vira a capa e o fundo, e as notas não mudam. A busca automática também consulta a loja do iTunes do idioma da música e, sem nenhuma capa, usa a miniatura do vídeo.
- **Buscar no Tekstowo / Letras**: em músicas em polonês ou português, um botão ao lado de **Buscar letra** abre no navegador a busca no tekstowo.pl ou no letras.mus.br. O idioma vem da letra ou do título; se eles não dizem, vale o escolhido.
- **Interface em polonês**: botão **PL** ao lado de PT e EN, incluindo as mensagens de erro. O log técnico fica em inglês.
- **Buscar letra** tenta de novo sem os extras do título ("(Official Video)", "feat.") quando a consulta exata não acha nada, e lista **outras versões da letra** para escolher. Os tempos só são usados quando o artista e a duração batem.
- **macOS (Apple Silicon)**, compilado a partir do código: o `setup-sidecar.sh` prepara o ambiente de IA, a separação vocal roda na GPU da Apple (Metal/MPS) com volta para a CPU, e o Tauri gera um `.app` com ícone e permissão de microfone. Microfone e teclado MIDI ainda por verificar. Windows e Linux não mudam.

### Corrigido

- Um link de **busca, playlist ou canal do YouTube** é recusado na hora, com aviso para usar o link do vídeo. Antes o yt-dlp baixava todos os resultados e a fila não andava.
- Letras em **polonês** são divididas em sílabas com o dicionário polonês em vez do português ("dzi-siaj", não "dzi-si-aj"): 71 de 75 palavras divididas à mão coincidem, antes eram 24.
- **Revisão**: uma nota confirmada não conta mais como duvidosa por causa de um salto de pitch, então o contador pode chegar a zero.
- **Revisão**: **Confirmar linha** também funciona sem nota selecionada: usa a linha sob o cursor de reprodução.

## [2.17.0] - 2026-12-27

Interface revista a partir da avaliação de um usuário novo: opções agrupadas, ajuda e rótulos acessíveis, Revisão aberta na linha suspeita e GAP pela 1ª nota cantada.

### Adicionado

- **Revisão**: botão **1ª nota no cursor**, ao lado do GAP: desloca a música inteira para a primeira nota cantada começar no cursor de reprodução (pedido no Reddit).
- **README**: seção **Problemas comuns**, requisitos separados entre "para usar" e "para desenvolver", e "Uso" em **Início rápido** + referência das opções.
- **Opções agrupadas** em "Saídas extras", "Áudio" e **Avançado** (recolhido; mostra quantas estão fora do padrão). O modelo do Whisper e os cookies do YouTube foram para o Avançado.
- **Linhas suspeitas do resultado** abrem a Revisão já posicionada nelas. Os arquivos do resultado aparecem pelo nome ("Chart", "Áudio"), com o caminho completo ao passar o mouse.
- Ao gerar com avisos na letra ("(2x)", "[Refrão]"), o app pede confirmação. Campo obrigatório vazio recebe o foco. Ao terminar, a tela rola até o resultado.
- Sem GPU, as etapas avisam que são bem mais lentas na CPU; na separação e no alinhamento, aviso de que a 1ª música baixa os modelos.
- **Sobre**: link para reportar problema e nota de licença (código MIT; pesos do MMS_FA CC-BY-NC 4.0). O Pix não aparece na interface em inglês.

### Corrigido

- Clicar no **?** de ajuda de uma opção marcava ou desmarcava a caixa. Agora o **?** só mostra a ajuda e também é alcançável pelo teclado e pelo leitor de tela.
- Os campos do formulário (link, título, artista, letra, idioma, BPM, pasta...) agora têm rótulo associado: clicar no texto foca o campo e o leitor de tela diz qual é.
- O **Sobre** fecha com `Esc`. O erro de validação é anunciado ao leitor de tela.
- O aviso de idioma no resultado mostrava códigos crus ("en", "pt") e dizia que a letra foi "transcrita" mesmo quando colada. Agora mostra o nome do idioma.
- **Respeitar os tempos de linha do .lrc** (antes "Limites de linha pelo .lrc") fica desabilitada quando não há letra sincronizada. As opções que dependem de outra aparecem esmaecidas.
- Rótulos sem jargão: "Backtrack" virou **Só o instrumental (sem voz-guia)** e "Modo verificação" virou **Conferência extra das linhas**.
- Na Revisão, os botões "Próxima flagrada" e "Próxima suspeita" viraram **Próxima nota duvidosa** e **Próxima linha a revisar**. "Precisão do alinhamento" virou **Modelo de reconhecimento (Whisper)**, com a ajuda explicando que o alinhamento principal não usa esse modelo.
- CLI: `--lyrics` não é mais obrigatório (sem ele, a letra é transcrita do áudio). `--title`, `--artist`, `--language` e `--out` ganharam ajuda, há um exemplo no `--help` e `--gap-ms` vale junto com `--gap_ms`.
- README: "Só o essencial" mantém o pacote revisável (o README dizia o contrário), React 19, tempo e tamanho do setup iguais aos da interface.

## [2.16.1] - 2026-12-26

Correção para a primeira publicação na Snap Store.

### Corrigido

- **Snap**: a loja recusava o pacote com `nonexistent icon path`, porque o atalho (`.desktop`) apontava para o ícone pelo nome do tema. Agora aponta para o PNG dentro do snap.

## [2.16.0] - 2026-12-26

Divisão silábica aprendida de charts humanos, cantar junto com dificuldade e calibração, exportar para o USDB e legendas do YouTube como letra.

### Adicionado

- **Cantar junto com dificuldade, como no UltraStar:** com o microfone ligado (`M`) na Revisão, escolha Fácil (±2 semitons), Médio (±1) ou Difícil (nota exata); a oitava não importa, como no jogo. O rastro fica branco onde você acerta, e o canto do piano roll mostra a % de acerto dos últimos 5 s. Notas freestyle não contam; no dueto filtrado, só conta o cantor visível.
- **Calibrar o atraso do microfone:** o botão "Calibrar" toca 6 cliques e mede quanto a sua voz chega atrasada (alto-falante, microfone, processamento); dá para ajustar à mão em ms. Se o cancelamento de eco apagar o clique, bata palma junto.
- **Exportar para o USDB (.txt):** botão na Revisão, ao lado do MIDI, que grava uma cópia do chart para enviar ao usdb.animux.de: sem os arquivos locais (`#MP3`, `#COVER`, `#VOCALS`...), com o link do YouTube no `#VIDEO:v=<id>` como o usdb_syncer lê, e fins de linha CRLF. Fica fora da pasta da música, para o jogo não mostrar um `.txt` sem áudio.
- **Usar legendas do YouTube como letra:** com link do YouTube, o botão ao lado de "Buscar letra" baixa só as legendas (manual primeiro; a automática no idioma original antes da traduzida), limpa marcações como `[Music]` e as repetições da rolagem, e entra como letra sincronizada não aprovada, igual à do LRCLIB. Legenda automática pede revisão.

### Alterado

- **Divisão silábica aprendida de charts humanos** (inglês, português, espanhol, alemão, italiano, francês e japonês em romaji), com as tabelas e regras do [Tune Studio](https://github.com/byzeni/tunestudio) (MIT). Palavras de 2+ sílabas divididas como no chart, medido na biblioteca: inglês 42% → 70%, português 77% → 88%, espanhol 68% → 93%, alemão 59% → 93% (as tabelas vêm de charts do USDB, como a biblioteca; só com as regras, sem a tabela de palavras: inglês 43% → 70%, espanhol 70% → 94%). Nas 55 músicas de teste, início de sílaba certo 0,630 → 0,637 e nota certa com o fim 0,239 → 0,244; nada piorou.

## [2.15.2] - 2026-12-23

Re-calcular pitches só nas notas selecionadas e geração em PC sem o Visual C++.

### Adicionado

- **Re-calcular pitches só nas notas selecionadas:** com uma ou mais notas selecionadas na Revisão, o botão "🎯 Re-calcular Pitches" mede só elas e não mexe no tom das outras. Nota longa (0,8 s ou mais) cujo tom muda é partida em nota + continuações "~", cada uma com o seu tom, como a geração faz com sílabas sustentadas. Estique a nota até o fim do canto antes, se ela saiu curta. Um Ctrl+Z desfaz. Sem seleção, o botão funciona como antes.

### Corrigido

- **Geração em PC sem o Visual C++ Redistributable:** a separação quebrava com `Could not find module ... libtorchaudio.pyd`, porque o `torchaudio` precisa do `VCOMP140.DLL`, que o Windows não traz (o `onnxruntime` e o `torch` precisam de `MSVCP140_1.dll` e `MSVCP140.dll`). O setup agora instala essas DLLs quando faltam, sem pedir administrador, e a verificação final carrega o `torchaudio`. Achado na certificação da Microsoft Store. Se a sua geração falhou assim, clique em "Atualizar ferramentas de IA".

## [2.15.1] - 2026-12-21

Editar músicas de outra origem sem estragar o chart (#58) e quebras de frase em harmonias (#55).

### Corrigido

- **Salvar não perde mais dados do chart importado (#58):** `#PREVIEWSTART`, `#EDITION`, `#START`, `#END` e qualquer outro cabeçalho que o USKMaker não usa são mantidos, assim como a posição das quebras de frase. Se você salvou na 2.15.0 uma música de outra origem, confira esses cabeçalhos.
- **Salvar grava no `.txt` que foi aberto (#58):** antes, um chart com outro nome ficava sem as edições e surgia um segundo `Artista - Título.txt`. Em dueto antigo com dois `.txt`, a Revisão abre o atual, e não o `[DUET].txt`.
- **Charts que não abriam ou abriam incompletos (#58):** arquivos em Windows-1252, com BOM, só com `#AUDIO` ou com `#RELATIVE:yes`.
- **Dueto importado:** as notas dos dois cantores entram em ordem de tempo, e as cantadas pelos dois voltam como "Ambos".
- **Harmonias em uma linha só (#55):** as harmonias de um cantor agora quebram a frase junto com o outro, no `.txt` e na lista de versos. Para corrigir um dueto já feito, abra na Revisão e salve.

## [2.15.0] - 2026-12-18

Importação de charts `.txt` sem dados auxiliares e separação dos cantores na revisão (#58, #55).

### Adicionado

- **Edição por cantor no dueto (#55):** seletor P1/P2/Ambos na barra da revisão; notas fora do cantor escolhido ficam translúcidas e não podem ser selecionadas. A lista de versos agora separa P1 e P2.

### Corrigido

- **Revisão sem dados auxiliares (#58):** pacotes com chart `.txt` e áudio podem ser revisados mesmo após a limpeza dos arquivos auxiliares. O USKMaker importa o chart ao abrir, recria `song_data.json` e recupera o chart caso esse JSON esteja inválido.

## [2.14.3] - 2026-12-17

Correções de dueto na tela de revisão (#54, #55, #56).

### Corrigido

- **Propriedades de várias notas (#54):** com duas ou mais notas selecionadas, "Tipo" e "Cantor" saíam da barra de propriedades e cobriam a legenda (regressão da 2.14.2). Agora ficam em linha, dentro dela.
- **Harmonia em vermelho (#55):** em dueto, o aviso de salto de pitch compara cada nota só com as vizinhas do mesmo cantor; duas vozes em harmonia não são mais marcadas como erro.
- **Melodia MIDI em dueto (#55):** notas de P1 e P2 ao mesmo tempo agora soam juntas (antes, só uma).
- **Dois `.txt` no pacote de dueto (#56):** a geração criava `Artista - Título [DUET].txt` e também `Artista - Título.txt`, e só o segundo recebia as edições da revisão. Duetos novos saem sem o sufixo `[DUET]` (no `.txt`, no áudio e nas imagens), e em pacotes antigos que só têm o `[DUET].txt` "Salvar" reescreve esse arquivo. Pacote que já tem os dois: o atual é o sem `[DUET]`; o outro pode ser apagado.

## [2.14.2] - 2026-12-16

Correções na tela de revisão: sobreposição por cantor no dueto e piano roll que não muda mais de tamanho (#51, #52).

### Corrigido

- **Sobreposição em dueto (#52):** notas de cantores diferentes podem soar ao mesmo tempo, então não geram mais aviso de validação, e "Corrigir sobreposições automaticamente" não encurta mais a nota de um cantor por causa do outro. Notas "Ambos" contam nos dois, e um conflito real do mesmo cantor agora é achado mesmo com uma nota do outro no meio.
- **Piano roll não muda mais de tamanho (#51):** a barra de propriedades da nota fica sempre visível, com altura fixa e mais baixa (desativada quando não há nota selecionada). A quebra de frase e o tempo da nota foram para a mesma linha dos campos, e as mensagens e os avisos de validação ficam à direita, com rolagem própria.

## [2.14.1] - 2026-12-14

Correções na tela de revisão: cabeçalho/rodapé fixos na janela e contraste das cores de dueto (#45, #46).

### Corrigido

- **Revisão com cabeçalho e rodapé fixos (#45):** a tela de revisão agora ocupa `100vh` em layout flexível — cabeçalho, barra de ferramentas, teclado e inspetor de nota ficam fixos na tela enquanto o piano roll ocupa o espaço restante e redesenha automaticamente (`ResizeObserver`) ao abrir/fechar o inspetor. A rolagem com o mouse sobre o piano roll (`wheel` não-passivo) e o acompanhamento da lista de versos ficaram contidos para não moverem a janela externa.
- **Contraste das cores de dueto e legenda (#46):** as faixas de cantor na revisão mudaram para ciano (`P1`), rosa (`P2`) e verde-limão (`Ambos`) com 4 px de altura e ganharam legenda na barra de cores quando o modo dueto está ligado.

## [2.14.0] - 2026-12-12

Dueto na tela de revisão e consertos relatados por @AriesBreath (#44, #45, #46, #47).

### Adicionado

- **Dueto na revisão (#46):** caixa "Dueto" na barra da revisão; em dueto, cada nota ganha uma faixa colorida com o cantor (P1 azul, P2 rosa, ambos lilás), o inspetor mostra e troca o cantor da nota (ou do grupo selecionado) e as teclas `1`, `2` e `3` passam a linha da nota selecionada para P1, P2 ou ambos. Nota sem cantor herda o da anterior ao salvar, para não sumir do `.txt`.

### Corrigido

- **Estimativa do setup:** a tela de configuração prometia ~2 GB e ~10 min; no teste do pacote da loja (10/12) o download levou ~1 h (só o PyTorch para GPU tem ~2,7 GB). O texto agora fala em vários GB e de 10 min a 1 h.
- **Melodia MIDI ao pausar (#44):** pausar com o playhead em cima de uma nota deixava o som da melodia ligado; agora ele para junto com o áudio.
- **Nome da nota no inspetor (#47):** o pitch da nota selecionada mostra também o nome da nota (ex.: `-5 (G3)`).
- **Revisão em telas grandes (#45):** a tela de revisão usa a largura toda da janela e a área das notas cresce com a altura (antes ficava presa em 380 px); a tela rola quando não cabe.

## [2.13.1] - 2026-12-10

Conserto da versão da Microsoft Store, que não conseguia preparar o ambiente de IA, e novos avisos de idioma e de letra curta.

### Adicionado

- **Publicação automática na Microsoft Store:** o workflow `.github/workflows/publish-msstore.yml` (encadeado em `build-windows.yml` nas tags `v*`) baixa o `USKMaker_v*.msix` gerado no Release e publica na Microsoft Store (`9PM26VDJM55R`) via `msstore` CLI, com suporte a disparo manual em modo rascunho (`--noCommit`).
- **Aviso de idioma no resultado:** quando a auto-transcrição percebe que a voz está em outro idioma que o escolhido, o aviso agora aparece no resumo do fim da geração, não só no log.
- **Aviso de letra curta:** ao colar a letra, o app avisa quando há poucas palavras para a duração do áudio (menos de 30 por minuto), sinal de refrão repetido que ficou de fora. Medido nos 1956 charts da biblioteca de referência: dispara em 2,8% das letras completas e em 30% das letras sem as repetições (nas músicas em que a repetição é ao menos 30% da letra).

### Corrigido

- **Versão da Microsoft Store sem os arquivos de IA:** o pacote MSIX guardava o código do sidecar e o script de instalação numa pasta em que o app não procura, então a instalação pela loja não conseguia preparar o ambiente nem gerar música. Afetava todos os MSIX até a v2.13.0.
- **Versão da Microsoft Store sem atualizador próprio:** instalado pela loja, o app não oferece mais o instalador do GitHub, que criaria uma segunda cópia do USKMaker; a loja cuida das atualizações.

## [2.13.0] - 2026-12-04

Aviso de idioma na auto-transcrição, folga mínima de 1 beat entre notas e código reorganizado.

### Adicionado

- **Aviso de idioma na auto-transcrição (D3):** sem letra, o app vota o idioma da voz em até 5 trechos de 30 s espalhados pela música e avisa no log quando ele difere do idioma escolhido (confiança ≥ 0,6). Não troca o idioma. Medido nas 57 músicas do seed-set: a votação acerta 57/57, contra 51/57 olhando só os primeiros 30 s (o padrão do Whisper).

### Alterado

- **Código reorganizado (F2):** `App.tsx`, `ReviewScreen.tsx` e `main.rs` foram quebrados em módulos menores, sem mudança de comportamento.

- **Folga mínima de 1 beat entre notas:** notas consecutivas da mesma trilha de cantor que saíam coladas (`gap = 0`) agora mantêm ao menos 1 beat de intervalo, encurtando apenas o final da nota anterior quando ela tem duração ≥ 2 beats — nenhum início (`start_beat`) é deslocado e notas de 1 beat ficam intactas. Evita que a janela de detecção de pitch nos jogos UltraStar herde o tom da nota anterior e melhora a tolerância de tempo ao cantar (medido em 1.967 charts humanos do USDB: 68,1% deixam ≥ 1 beat em todas as notas, mediana de `gap = 0` igual a 0,0%).

## [2.12.0] - 2026-12-04

Sincronia: fusão por linha com o Whisper, `.lrc` do LRCLIB com folga, aviso de refrão faltando e âncora manual na Revisão; pitch na faixa C2–C6; vídeo local como fundo.

### Alterado

- **Modo verificação ligado por padrão (C7):** o Whisper passa a conferir o início de cada linha em toda música, o que melhora a marca de linhas suspeitas na Revisão (encontra cerca de 80% das linhas erradas, contra 66%). Liga sozinho só quando o app usa a GPU (custa cerca de 20 s a mais por música; na CPU seriam minutos); dá para ligar ou desligar na caixa "Modo verificação" ou com `--verify-alignment` / `--no-verify-alignment` na CLI.
- **Fusão por linha com o Whisper (C1):** quando o Whisper já rodou (arbitragem ou modo verificação), uma sequência de linhas em que o CTC alinhou palavra em cima de silêncio e começa a mais de 1 s do Whisper passa a usar os tempos do Whisper, sem sair da ordem das linhas vizinhas. Simulado nas 55 músicas do seed-set com o modo verificação: `w_1s` 0,878 → 0,882, 2 músicas melhoram mais de 0,05 e nenhuma piora.
- **Pitch na faixa C2–C6 (I1):** o detector de pitch passa a procurar a nota entre 65 e 1050 Hz (antes ia até C7). Harmônicos e gritos acima de C6 viravam notas absurdas; medido nas 55 músicas do seed-set, a correlação do contorno de pitch com o gold sobe de 0,688 para 0,721 (20 músicas melhoram, nenhuma piora) e o acerto a ±2 semitons (módulo 12, como o jogo compara) não muda.

### Adicionado

- **Âncora manual na Revisão (C6):** selecione uma nota, toque a música até o ponto em que aquela linha começa de verdade e aperte "Ancorar início aqui" (atalho `H`); a linha mostra a âncora (⚓) na lista de versos. Com 1, 2 ou 3 âncoras em volta de um trecho fora do lugar, "Realinhar com âncoras" refaz o alinhamento CTC só ali, cada âncora como fronteira de bloco (a mesma maquinaria do `.lrc` aprovado), e regera as notas do trecho (sílabas, melisma, pitch) como na geração. Linhas antes da 1ª âncora e depois da linha da última não mudam, nem as edições já feitas nelas (só a cauda de uma nota da linha anterior que passe da 1ª âncora é encurtada); âncora que cairia antes de uma nota da linha anterior começar, ou em cima da linha seguinte, é recusada com o motivo. A 1ª palavra de cada linha ancorada sai verde ("conferida"). Não separa a voz de novo: usa o stem vocal de `_work`, o `[VOC]` do pacote ou, sem eles, o áudio do pacote (menos preciso). O resultado é uma edição comum: `Ctrl+Z` desfaz e só vai pro disco ao salvar.
  - Simulado nos caches do seed-set (55 músicas, emissões guardadas, CPU; `eval/anchor_sim.py`): ancorando a 1ª linha a mais de 1 s do gold e a próxima linha boa, nas 66 linhas entre as âncoras (39 músicas) o erro mediano de início cai de 1,07 s para 0,09 s; linhas a mais de 1 s do gold, 53% → 14%; 34 melhoram e 2 pioram mais de 0,3 s (as duas já erravam mais de 6 s).
- **Aviso de refrão que falta na letra (C5):** quando há um trecho longo com voz sem nenhuma palavra da letra e um par de linhas da letra encaixa ali, o log da geração avisa o minuto e as linhas, pedindo para escrever a repetição por extenso. Só avisa, não muda o alinhamento. Simulado: acusa 53–65% das letras com o refrão omitido, com 7% de alarme falso em letras completas.
- **`.lrc` do LRCLIB com folga (C3):** cada linha do `.lrc` baixado vira âncora com tolerância de 1 s num único alinhamento global, em vez de cortar a música em blocos no horário exato. Medido nas 55 músicas do seed-set: empata com `.lrc` exato e, com as linhas erradas em ±2 s, `w_1s` 0,851 → 0,865 (11 músicas melhoram, 4 pioram). O `.lrc` aprovado por você e a opção de limites estritos continuam com o corte exato.
- **Vídeo local vira o fundo (I3):** escolher um arquivo de vídeo (mp4, mkv, webm, mov) como fonte agora inclui o próprio vídeo no pacote como `#VIDEO`, copiado como está (sem transcodificar), sem `#VIDEOGAP` (áudio e vídeo são a mesma gravação) e sem baixar videoclipe do YouTube. "É vídeo" é decidido pelo ffprobe ignorando a capa embutida (`attached_pic`): mp3/m4a/flac com capa continuam sendo só áudio.
- **"A entrada já é só a voz" (I4):** para a cappella ou faixa de voz exportada de um projeto, a caixa (por música, nunca salva como padrão) ou `--skip-separation` na CLI pula a separação. O instrumental vira silêncio da mesma duração (no YARG o `song.ogg` sai mudo e a voz fica só no `vocals.ogg`), BPM e tom são medidos na voz, a 2ª separação do resgate 4c não roda e backtrack, vozes de apoio e faixas separadas são ignorados com aviso. O resgate 4b (voz principal) segue valendo.

### Corrigido

- **Resgate que espremia a letra inteira num trecho:** quando a voz principal isolada sai quase muda, o realinhamento do Whisper sem nenhuma âncora podia vencer o resgate e a arbitragem por ter "zero palavras interpoladas" (Blood On The Dance Floor com o Roformer: `w_1s` 0,74 → 0,02). Com menos de 5% de palavras ancoradas, as realinhadas agora contam como não medidas. Nos caches do Demucs de produção nenhuma música muda.
- **Teclado MIDI conectado duas vezes:** a conexão automática ao abrir a Revisão e um clique em "Teclado MIDI" ao mesmo tempo (ou o duplo efeito do React no `tauri dev`) abriam o teclado duas vezes, e o primeiro par de escutas ficava vivo sem jeito de fechar (cada tecla chegava em dobro). Agora uma conexão em andamento ignora o segundo pedido.
- **Desfazer depois de gravar com `R`:** o passe de gravação guardava um único ponto de desfazer na 1ª nota mudada; uma edição feita à mão no meio do passe (arrastar, dividir, desfazer...) passava a dividir o mesmo `Ctrl+Z` com as notas gravadas depois dela. Agora, depois de qualquer outra edição, desfazer ou refazer, a próxima nota gravada abre um ponto de desfazer novo.

## [2.11.0] - 2026-12-02

Contribuição de @FLoggedful (PR #40). Obrigado!

### Adicionado

- **GPU AMD no Windows (ROCm):** sem NVIDIA, o "Configurar ambiente de IA" agora reconhece uma Radeon RX 6000, RX 7000 ou RX 9000 e instala o PyTorch com ROCm dos builds noturnos da AMD para a família da placa (antes uma Radeon ficava sempre na CPU). O Whisper também vai para a GPU, pelo build ROCm oficial do CTranslate2 (se ele falhar, só o Whisper fica na CPU). O chip de ambiente passa a mostrar a placa AMD. `USKMAKER_ROCM_FAMILY=<família>` força outra família (ou `cpu`).
  - Medido numa RX 6800 XT, mesma música de 5 min, CPU (Ryzen 9 3900X) contra GPU: Demucs 2 min 36 s → 26 s; alinhamento CTC 1 min 33 s → 9 s; resgate da voz principal (MelBand Roformer) mais de 40 min (estimado pelo progresso) → 1 min 32 s; Whisper medium em 90 s de áudio 112 s → 12,4 s.
  - O whisperx pede torch 2.8, que a AMD não publica para Windows: no caminho AMD o setup instala o torch 2.9.1 fixo (ROCm 7.13) por cima do pin, só ali. NVIDIA e CPU não mudam.
  - No Windows com ROCm o pipeline desliga o MIOpen (o build da AMD não compila os kernels de instance_norm/LSTM que o VAD do pyannote usa) e libera os dois runtimes de OpenMP do torch e do CTranslate2 no mesmo processo.
  - Se o torch ROCm não instalar (build noturno retirado pela AMD), o setup cai para o torch de CPU em vez de falhar; se o CTranslate2 ROCm instalar mas não importar, volta o do PyPI e o Whisper fica na CPU.

## [2.10.0] - 2026-11-30

Contribuições de @FLoggedful (PRs #39, #41, #42 e #43). Obrigado!

### Adicionado

- **Teclado MIDI na Revisão:**
  - Novo botão "🎹 Teclado MIDI" conecta todas as entradas MIDI (teclado plugado depois também entra). No Windows a leitura é nativa (crate `midir`), porque o WebView2 só oferece a permissão de SysEx e o Web MIDI ficaria bloqueado; nos outros sistemas usa Web MIDI. A tecla segurada acende no piano e vira uma faixa na altura dela por cima das notas, para comparar com a nota sob o playhead.
  - No Windows o teclado conecta sozinho ao abrir a Revisão; desligado no botão, fica desligado nas próximas vezes.
  - Controle de volume "🔊 Teclas" (0 = mudo, lembrado entre sessões): as teclas tocam num sintetizador por cima da música, para achar a melodia de ouvido.
  - Piano horizontal embaixo do editor (C2-C7, com o nome de cada tecla branca, como o piano lateral): acende as teclas apertadas no teclado MIDI ou com o mouse. Clicar toca a nota, arrastar faz glissando, e o mouse grava igual ao teclado MIDI, então dá para usar o "⏺ Gravar" sem teclado nenhum.
  - "⏺ Gravar" (atalho `R`): com a música tocando, cada nota fica com o pitch da tecla segurada durante ela, no teclado MIDI ou no piano da tela. Ganha a tecla que mais durou dentro da nota, então apertar um pouco antes ou depois, ou um legato desleixado, não muda o pitch da vizinha. O timing não muda, só o pitch; notas freestyle ficam de fora; cada passe de gravação é um único `Ctrl+Z`.
- **Edição estilo DAW na Revisão:**
  - "✂ Dividir" (atalho `S`, `Esc` sai): clicar numa nota divide ali, no beat mais perto (uma linha tracejada mostra onde). A 2ª parte vira `~`, a continuação da mesma palavra, e recebe o espaço de fim de palavra, como o pipeline e o editor oficial gravam; a quebra de frase vai junto para o fim. `Ctrl+E` divide a nota selecionada no playhead.
  - `Ctrl+C`, `Ctrl+X` e `Ctrl+V` copiam, recortam e colam notas, com as quebras de frase entre elas; a colagem começa no playhead.
  - `Ctrl+D` duplica a seleção logo depois dela. Numa nota só, continua a palavra: uma nota `~` do mesmo tamanho, sem passar do início da nota seguinte.
  - Cada ação é um único `Ctrl+Z`.
- **Legenda da Revisão mais limpa:** as cores das notas viram uma linha de itens com rótulos curtos, sem travessão, e os atalhos saem da linha corrida para um painel recolhível "⌨ Atalhos do teclado", em quatro grupos (Notas, Editar, Tocar e navegar, Tocar junto) com as teclas desenhadas. Entram atalhos que já existiam e não estavam listados (`C`…`B`, `Tab`, `N`, `M`, `P`).
- **Clique de metrônomo na Revisão** (controle de volume "🥁 Clique", 0 = desligado, que é o padrão; atalho `T` liga e desliga sem perder o volume): um clique a cada tempo durante o playback, no andamento do `#BPM` (dobrado/dividido para 70-180 por minuto) e alinhado aos ataques da música, medidos no áudio decodificado, já que o `#GAP` é onde a 1ª nota começa, não um tempo forte.

### Alterado

- **CI:** PR vindo de fork compila sem assinar o updater (o GitHub não entrega a chave a forks, e o build falhava na assinatura).

### Corrigido

- **Configurar Ambiente de IA sem NVIDIA no Windows:** desde a v2.2.0 a etapa das dependências falhava em toda máquina sem placa NVIDIA (`Failed to parse: '-'`): o PowerShell entregava o pacote `audio-separator[cpu]` ao uv uma letra por argumento. Com NVIDIA não acontecia.
- **Auto-transcrição e detecção de trechos faltantes com o modelo "auto":** o padrão do app para o modelo do Whisper é "auto", e essas duas etapas o passavam cru ao faster-whisper, que recusa o nome (`Invalid model size 'auto'`). Sem letra (auto-transcrição) a geração quebrava; com letra, a detecção de trechos faltantes falhava em silêncio em toda música (só no `pipeline_debug.log`). Agora as duas resolvem o modelo e o device do Whisper como o alinhamento já fazia (`whisper_for`).

## [2.9.0] - 2026-11-20

### Adicionado

- **Índice de linhas para revisar no fim da geração:** o resultado lista as linhas com nota suspeita (estimada ou de confiança baixa), com o minuto de cada uma, até 8, e quantas são no total.
- **Confirmar linha na Revisão:** botão "Confirmar linha" (atalho `K`) marca a linha da nota selecionada como conferida. Ela fica verde, sai da contagem de "Linhas suspeitas" (gravado no `song_data.json` ao salvar; `Ctrl+Z` desfaz).

### Alterado

- **CI:** a publicação no AUR e na Snap Store passa a ser chamada pelo build do Linux depois de anexar o `.deb` ao release (o gatilho antigo, `release: published`, nunca disparava).

## [2.8.0] - 2026-11-14

### Adicionado

- **Modo Verificação (opcional, desligado por padrão):**
  - Nova caixa "Modo verificação" nas opções (e `--verify-alignment` na CLI). Quando o CTC é mantido sem arbitragem, roda também um alinhamento simples do Whisper só para conferir o início de cada linha: a linha que discorda dele em mais de 1 s ganha a marca de suspeita. Os tempos das notas e a escolha do alinhador não mudam, só o aviso na Revisão; se o Whisper falhar, a geração segue com a marca de antes.
  - Medido em 33 músicas com chart feito à mão (as do lote em que o CTC é mantido, com o Whisper large-v3 do app): a marca de linha suspeita encontra 80% das linhas erradas, contra 66% sem o modo, e a precisão sobe de 0,44 para 0,50. Linhas em que os dois alinhadores concordam (62% delas) têm só 2,6% de erro. Custa cerca de 20 s a mais por música com GPU, bem mais sem GPU.

### Corrigido

- **Capa, Fundo e Ano de Outra Música:** iTunes, Deezer, MusicBrainz e Discogs pegavam o primeiro resultado da busca sem conferir. Agora o resultado só é aceito quando artista e título batem com a busca (ignorando acento, pontuação, "The" inicial e participações como "feat."). Sem resultado parecido, o pacote segue sem aquela fonte: nenhuma capa é melhor que a capa de outra música. Ideia vinda do [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT).
- **Arquivos de Fila:** salvar e carregar fila só aceita arquivos `.json`, e a leitura recusa arquivos acima de 5 MB.
- **Log Certo no Erro "Sidecar Encerrou":** quando o sidecar morre logo ao iniciar, a mensagem apontava um `_process_output.log` que nem chegava a ser criado. Agora aponta o `_server_session.log` da pasta de dados, onde o erro fica registrado.

### Segurança

- **Content Security Policy na Janela do App:** a janela tinha a CSP desligada. Agora scripts e estilos só vêm do próprio app, imagens e mídia só pelo protocolo de arquivos locais do Tauri, e conexões só para o próprio app (a busca no LRCLIB passa pelo lado Rust).
- **CI:** as actions do GitHub passam a ser fixadas pelo commit (o workflow de release assina as atualizações automáticas), e os testes do frontend (`npm test`) passam a rodar no build do Windows.

### Nota

- **Números da v2.7.0 Revistos:** a melhora da marca de linha suspeita publicada na v2.7.0 (precisão 0,42 → 0,55, recall 0,61 → 0,74) foi medida com o Whisper *medium*, que não é o que o app usa. Remedida com o large-v3 do app e o código atual: o recall sobe de 0,58 para 0,66, com precisão igual (0,45 → 0,44). O ganho é real, mas menor. Com o Whisper large-v3 o app também ficou melhor no geral do que os números antigos mostravam: na base de 55 músicas, `w_1s` médio 0,838 → 0,878, mediana 0,881 → 0,923, colapsos 3 → 1.

## [2.7.0] - 2026-11-14

### Adicionado

- **Revisão: Contador e Salto por Linha Suspeita:**
  - A barra da tela de revisão mostra "Linhas suspeitas: N de M" e ganha o botão **Próxima suspeita** (atalho `L`), que seleciona a primeira nota da próxima linha marcada, leva o áudio até ela e centraliza o piano roll. Complementa o "Próxima flagrada", que anda nota a nota.

### Alterado

- **Linhas Suspeitas Mais Certeiras na Revisão (alinhador CTC):**
  - A marca vermelha de "linha suspeita" deixa de depender só do score de linha. Entram dois sinais: palavra alinhada sobre **silêncio** do vocal isolado e, quando o Whisper roda na arbitragem, linha cujo início **discorda dele em mais de 1 s** (o resultado do Whisper era descartado quando o CTC ganhava). Linha em que os dois alinhadores concordam deixa de ser marcada; palavra interpolada do Whisper não conta como discordância.
  - Medido em 51 músicas / 2.879 linhas com chart feito à mão (`python-sidecar/eval/error_anatomy.py`): precisão da marca 0,42 → 0,55 e recall 0,61 → 0,74, marcando menos linhas (23,1% → 21,8%). Os tempos das notas não mudam, só o aviso; resgate e arbitragem seguem decididos pelo score.

## [2.6.1] - 2026-11-13

### Corrigido

- **Publicação no itch.io Encadeada ao Build do Release:**
  - O workflow `publish-itch.yml` nunca disparava sozinho: o Release é criado com o `GITHUB_TOKEN` dentro do `build-windows.yml`, e eventos gerados por esse token não acionam outros workflows (`release: published`). Agora ele é um workflow reutilizável (`workflow_call`) chamado pelo job `publish-itch` do `build-windows.yml` em tags `v*`, como já acontecia com o `publish-winget`.
  - Disparo manual sem `release_tag` e fora de uma tag agora falha na hora com mensagem clara, em vez de esperar 20 minutos por um release inexistente.
- **Release sem o MSIX Antigo (2.2.0):**
  - O arquivo `packaging/msix/USKMaker_2.2.0_x64.msix` deixou de ser versionado e o Release passa a anexar apenas o pacote da versão (`USKMaker_vX.Y.Z.0_x64.msix`), sem o 2.2.0 obsoleto nem a cópia sem versão no nome.
- **Limpeza de Títulos de Vídeo do YouTube:**
  - A remoção de emojis não deixa mais caracteres invisíveis (seletores de variação, *zero-width joiners*) no título e no nome da pasta.
  - Ruídos em português e espanhol, como `(Vídeo Oficial)`, `(Clipe Oficial)`, `(Letra)`, `(Legendado)` e o sufixo após `|`, agora são removidos.
- **Limites Estritos do `.lrc` Preservados nos Resgates do Whisper:**
  - Os limites de linha pelo `.lrc` agora são mantidos quando um passe de resgate do Whisper (vocal principal, VAD sensível ou segunda separação) vence o alinhamento.
- **Documentação:**
  - Crédito ao [Karaokiza](https://github.com/vicsaizo/Karaokiza) (MIT, de vicsaizo), que inspirou as melhorias da v2.6.0, adicionado ao README.
  - `package-lock.json` alinhado à versão do app (ainda indicava 2.1.0).
- **Resoluções Acima de 1080p Voltam a Valer (1440p / 2160p / Sem limite):**
  - A preferência por H.264 (`avc1`) da v2.6.0 valia para qualquer teto, mas o YouTube não oferece H.264 acima de 1080p: escolher 1440p, 2160p ou "Sem limite" entregava 1080p em silêncio. Agora o H.264 só é preferido até 1080p; acima disso o download segue o teto escolhido (AV1/VP9), e a dica da opção avisa que alguns players não reproduzem esses formatos.

## [2.6.0] - 2026-11-13

### Adicionado

- **Distribuição no itch.io (`walterfr/uskmaker`)**:
  - Workflow automatizado `.github/workflows/publish-itch.yml` via Butler CLI para publicação de releases nos canais `windows` (`.exe`) e `linux` (`.AppImage`).
  - Badge oficial do itch.io adicionada ao cabeçalho da documentação.
- **Melhorias na Extração e Download do YouTube (inspiradas no Karaokiza)**:
  - **Priorização do Codec H.264 (AVC1)**: seleção de formato no `yt-dlp` prioriza `[vcodec^=avc1]` para garantir que vídeos baixados do YouTube executem com aceleração e sem engasgos em todos os players UltraStar.
  - **Limpeza de Sufixos de Canal (`- Topic` e `VEVO`)**: remove automaticamente sufixos de canais automáticos do YouTube Music e VEVO no preenchimento do artista.
  - **Higienização de Emojis em Títulos**: remoção de caracteres de emoji em títulos de vídeos do YouTube para evitar problemas em sistemas de arquivos legados ou tags ID3.

## [2.5.1] - 2026-11-12

### Corrigido

- **Eliminação de Sobreposição e Inversão entre Versos Consecutivos:**
  - Particionamento estrito de janelas temporais em `lrc_blocks`: os limites de cada bloco de verso agora terminam exatamente onde o verso seguinte se inicia, eliminando o sangramento temporal (`pad` bidirecional) que permitia que o final de uma linha competisse pelo áudio do início da próxima.
  - Garantia de monotonicidade em `fill_missing`: assegura que nenhuma palavra comece antes do término da palavra anterior, prevenindo inversões temporais no alinhamento acústico CTC.
  - Resolução de inversões residuais em `build_song.py`: correção limpa de eventuais descompassos de arredondamento de beat entre versos para impedir notas sobrepostas ou fora de ordem no arquivo UltraStar e no piano roll da tela de revisão.

## [2.5.0] - 2026-11-12

### Adicionado

- **Alinhamento Estrito por Verso (.lrc) & Proteção Anti-Colapso (Rock/Metal):**
  - **Detecção e Resgate de Colapso de Linhas (`detect_line_collapse`)**: identifica quando o alinhador acústico CTC livre colapsa versos consecutivos espaçados no `.lrc` em menos de 0,8 s (típico em vocais com drive, screaming, Heavy Metal ou Rock com instrumentação densa). Quando detectado, o CTC re-alinha automaticamente os versos confinados em janelas (`lrc_blocks`), impedindo que versos inteiros se amontoem numa fração de segundo.
  - **Aprovação Automática de `.lrc` Manual**: letras sincronizadas coladas ou carregadas manualmente na interface agora são tratadas imediatamente com prioridade máxima (`[uskmapproved:1]`), guiando o alinhamento como verdade humana sem serem descartadas por heurísticas de concordância prévia.
  - **Opção na Interface (Toggle Anti-Colapso)**: novo checkbox *"Limites de linha pelo .lrc (Anti-colapso Rock/Metal)"* na tela inicial (com persistência de preferências), permitindo forçar limites estritos de início e fim por verso diretamente no alinhador.

### Corrigido

- **Certificação Microsoft Store (MSIX / DisplayName / Offline):**
  - Unificação de `<DisplayName>` e `<uap:VisualElements DisplayName>` no `AppxManifest.xml` para coincidir estritamente com o nome reservado na loja (`USKMaker`), resolvendo a política 10.1.1.1.
  - Habilitado `default = ["custom-protocol"]` no `src-tauri/Cargo.toml` para garantir que o bundle web de produção seja sempre embutido no executável do pacote MSIX, prevenindo o erro de página não funcional (`localhost refused to connect` / política 10.1.2.10).
  - Correção de `TargetDeviceFamily.MinVersion` para `10.0.17763.0` no empacotador `build-msix.ps1`, eliminando o erro de validação de versão mínima da loja.

## [2.4.0] - 2026-11-10

### Adicionado

- **Leitura Nativa de Tags e Duração de Áudio em Rust (`lofty`):**
  - Leitura instantânea (<2 ms) de metadados de áudio (título, artista, álbum, ano, gênero e duração) diretamente no Rust (`uskmaker-core`) com a crate `lofty`.
  - Elimina overhead de subprocesso Python e funciona imediatamente ao selecionar arquivos locais, inclusive antes de configurar o ambiente de IA.
- **Suporte a Enhanced LRC (Karaokê por Palavra):**
  - Higienização e remoção automática de tags de timestamp intra-linha (`<mm:ss.xx>`) no frontend e no sidecar (`align.py`), impedindo que marcações de karaokê poluam a letra.
  - Parser dedicado `parse_enhanced_lrc_words` para extração de âncoras acústicas finas no nível de palavra.
- **Automação de Pacote MSIX para a Microsoft Store no CI:**
  - Inclusão do passo de empacotamento com `MakeAppx` no workflow `.github/workflows/build-windows.yml`.
  - O pacote `USKMaker_vX.Y.Z.0_x64.msix` agora é compilado e anexado automaticamente a cada Release do GitHub.

## [2.3.0] - 2026-11-09

### Adicionado

- **Melodia MIDI e Áudio Feedback no Editor de Revisão:**
  - Botão **🎹 Melodia MIDI** (atalho `P`) na barra de ferramentas: toca as notas do chart com sintetizador em tempo real sincronizado ao playhead, facilitando a conferência auditiva da melodia e afinação contra o áudio da música.
  - **Feedback sonoro instantâneo**: clicar em notas, arrastar o tom verticalmente ou ajustar pitch com o teclado (`↑`/`↓` ou letras `C` a `B`) agora emite o tom exato da escala musical imediatamente via Web Audio API.
- **Suporte Nativo a Escritas sem Espaços (Japonês e Chinês):**
  - Segmentação morfológica automática (*wakachigaki* via `pykakasi` para japonês e por ideogramas para chinês) em `align.py`, dividindo versos contínuos em palavras antes do alinhamento fonético e prevenindo o colapso de frases inteiras em notas únicas.
  - Divisão silábica por moras em `syllabify.py`, agrupando pequenos kana (`っ`, `ー`, `ょ`, `ゅ`, `ゃ`) e caracteres CJK preservando pontuações de borda.
- **Empacotamento MSIX Nativo para Windows e Microsoft Store:**
  - Script automatizado `scripts/build-msix.ps1` com geração de manifestos completos, identidade `walterfr.UltraStarKaraokeMaker` e assets em todas as escalas visuais para publicação oficial na Microsoft Store (Store ID: `9PM26VDJM55R`).

## [2.2.0] - 2026-11-08

### Adicionado

- **Arbitragem Guardada entre Alinhador CTC e Whisper:** seleção inteligente entre alinhamento acústico CTC (`MMS_FA`) e Whisper (`large-v3`) com base na taxa de interpolação e pontuação de confiança em palavras discordantes (`dis_sc_gap > 0.25`), evitando substituições quando o Whisper colapsa e elevando a precisão sem intervenção manual.
- **Dicas para Idiomas sem Espaços (Japonês/Chinês):** orientações e documentação detalhada para processamento de escritas contínuas (*wakachigaki* / Romaji) e aviso sobre o download inicial do modelo acústico do Hugging Face.

### Corrigido

- **Compatibilidade CUDA 12 no ONNX Runtime (GPU):** trava de versão `onnxruntime-gpu<1.21.0` no instalador do ambiente de IA (`setup-sidecar.ps1`), prevenindo que o pacote baixe versões compiladas para CUDA 13 que caíam silenciosamente para a CPU durante o resgate de lead vocal via RoFormer (acelerando o processo de 1h30m para ~15s em GPUs NVIDIA).
- **Preservação de Início de Notas em Melismas Longos:** adicionada guarda `MIN_TRIMMED_SUFFIX_S = 0.10` em `ctc_align.py` para não descartar a consoante/sílaba inicial antes de vogais prolongadas pós-gap, corrigindo atrasos de alinhamento em músicas com notas sustentadas.
- **Deduplicação de Escala de Pitch na Revisão:** refatoração de cálculo de limites e escala de pitch centralizada em `computePitchScale` no editor de revisão.

## [2.1.0] - 2026-11-07

### Adicionado

- **Sing-along: o microfone desenha o seu pitch em tempo real por cima das notas, na tela de Revisão.** Botão **🎤 Cantar junto** (atalho `M`) na barra de ferramentas: enquanto a música toca, o app capta o microfone, detecta o tom da sua voz (McLeod Pitch Method via `pitchy`) e traça um rastro rosa sobre o piano roll, na mesma escala das notas, para comparar o que você canta com o que a nota pede. Tudo roda localmente na tela: o áudio do microfone só é analisado, nunca gravado nem enviado. Use fones — nos alto-falantes o microfone capta a própria música. Estava em `main` desde 13/09 como "wip", incluído nas versões 2.0.x sem registro aqui.

### Corrigido

- **Sing-along:** o traçado deixa de ligar duas notas com uma reta falsa quando você fica em silêncio; voltar a música (clicar mais atrás) zera o rastro em vez de desenhar uma linha para o "futuro"; só entram leituras na faixa de voz cantada (70–1200 Hz); o botão ligado agora muda de cor (a classe existia mas não tinha estilo); e o botão some em WebViews sem suporte a microfone (ex.: Linux/webkit2gtk), em vez de falhar ao clicar.
- **Build, Dependências e Validação em Escala do CTC (`n=55`):** atualização do Vite `4.5 -> 8` e `@vitejs/plugin-react` `4 -> 6` (zerando todas as vulnerabilidades de `npm audit`), leitura de `TAURI_ENV_PLATFORM` / `TAURI_ENV_DEBUG` no `vite.config.ts`, proteção de `getCurrentWindow()` no preview do navegador e validação empírica do alinhador padrão CTC (`MMS_FA`) nas 55 músicas do seed-set (colapsos catastróficos reduzidos de 7 para 3; erro médio de início `2315 -> 576 ms`, `-75%`).

## [2.0.2] - 2026-11-03

### Corrigido

- **Sincronização de Release no WinGet:** atualização de manifesto e alinhamento de versão com o repositório oficial da Microsoft (`microsoft/winget-pkgs`), prevenindo erro 404 em instalações via CLI.
- **Suporte ao Pacstall:** inclusão de badge oficial e instruções de instalação via `pacstall -I uskmaker-deb` após aprovação do pacote no repositório de programas do Pacstall.

## [2.0.0] - 2026-11-02

### Adicionado

- **Gerenciador de Biblioteca de Músicas UltraStar:** ao selecionar uma pasta raiz contendo múltiplas músicas ("Abrir existente"), o USKMaker varre recursivamente a coleção (até 3 níveis), exibindo uma interface elegante com contagem total, busca/filtro instantâneo por artista ou título, badges de integridade de mídia (`Capa`, `Fundo`, `Vídeo`) e botão para abrir qualquer faixa diretamente na tela de Revisão.
- **Importação nativa de `.txt` UltraStar legados e de terceiros em Rust:** parser completo implementado em `rust-core` (`Song::from_txt_str` / `Song::from_txt_file`). O aplicativo agora abre diretamente pastas com arquivos `.txt` antigos da comunidade (mesmo sem `song_data.json`), permitindo tocar o áudio e rodar o "🎯 Re-calcular Pitches (IA)" com 1 clique para salvar pacotes atualizados e afinados.
- **Atalhos de teclado rápidos para edição de pitch no Piano Roll:** teclas `C`, `D`, `E`, `F`, `G`, `A`, `B` aplicam a respectiva nota musical na oitava atual com reprodução de áudio imediata para conferência auditiva. `Shift + Letra` aplica o sustenido (`#`), e `Shift + ↑ / ↓` transpõe a oitava inteira (+12 / -12 semitons).
- **Resolução Automática de Sobreposições no Frontend:** botão "Corrigir sobreposições automaticamente" na caixa de avisos da tela de Revisão que trunca a duração de notas sobrepostas exatamente no beat inicial da nota seguinte.
- **Suporte a Notas de Rap (`R`) e Golden Rap (`G`):** suporte completo nas pipelines de Rust, Python e TypeScript para marcação de notas faladas rítmicas (`R`) e douradas (`G`), com opção `--detect-rap` para frases articuladas sem F0 tonal sustentado.
- **Backend de Separação com Mel-Band RoFormer:** suporte nativo a `--separator roformer` via `audio-separator`, além de abstração dinâmica do caminho de stems (`_work/stems/**/vocals.wav`) no Rust e no Python, desacoplando o pipeline de modelos fixos.
- **Alerta de Colapso de Alinhamento (< 15 PPM):** aviso automático durante a Etapa 4 para faixas longas (> 60s) com densidade de palavras anormalmente baixa, prevenindo corrupção silenciosa de alinhamento.
- **Refatoração e Validação Empírica da v1.0.0:** parâmetro explícito `allow_silence_split: bool = True` adicionado em `detect_melisma_notes`, validado contra cache de 59 músicas sem anomalias (+0,70% de melismas, zero quebra de métrica).

## [1.0.0] - 2026-11-02

### Adicionado

- **Detecção automática de Tom Musical (`Key Detection`), tag `#TAGS` e botão "Ajustar à Escala" (*Snap to Scale*) na Revisão.** O pipeline agora estima a tonalidade da música (`C major`, `A minor`, etc.) na Etapa 3 analisando o croma CQT da faixa instrumental contra os 24 perfis tonais de Krumhansl-Kessler (com suporte automático a transposição `--transpose`) e grava `#TAGS:key: <Tom>` no `.txt` UltraStar. Na tela de Revisão, é possível escolher o tom (ou inferi-lo das notas em pacotes antigos) e clicar em **"Ajustar à Escala"** para quantizar notas fora da escala (±1 semitom) para o grau válido mais próximo.
- **Botão "🎯 Re-calcular Pitches (IA)" e Score de Aderência Vocal (`0–10.000 pts`) na Revisão.** Permite re-extrair apenas os pitches das notas na voz original (`SwiftF0` + dobra de oitava) preservando os tempos e sílabas atuais — ideal para atualizar charts antigos da comunidade ou reavaliar trechos reajustados manualmente — e calcula o Score Vocal (`0–10.000 pts`, padrão UltraStar: `9.000` notas/golden + `1.000` bônus de frase, modos *Simple* e *Oitava Exata*).
- **Corte de silêncio interno em sílabas médias (`~`) e gate acústico RMS no `PitchExtractor`.** Quadros com energia acústica em silêncio (`< -50 dBFS` e `< -30 dB` do pico da palavra) agora têm o `voicing` zerado para não esticar notas por cima de pausas respiratórias ou caudas de reverberação, e sílabas entre `0,40 s` e `0,80 s` com lacuna de silêncio interno `>= 0,15 s` são automaticamente divididas em duas notas com continuação `~`.

## [0.29.0] - 2026-11-01

### Adicionado

- **Filtro por Álbum (`album_name`) na busca do LRCLIB para arquivos locais.** Ao selecionar um arquivo de áudio local com tag de álbum preenchida, a busca consulta primeiramente o registro do álbum exato (com fallback automático caso não exista) e prioriza candidatos do mesmo álbum no desempate do `/api/search`.
- **Layout em grid 100% responsivo nos cartões `PACOTE` e `OPÇÕES`.** Os seletores do cartão `PACOTE` (`.package-grid`) e as caixas de seleção do cartão `OPÇÕES` (`.options-grid`) agora se organizam automaticamente em múltiplas colunas lado a lado que se adaptam dinamicamente à largura da janela.

## [0.28.0] - 2026-11-01

### Adicionado

- **Atualizações automáticas OTA via GitHub Releases (`tauri-plugin-updater`).** O USKMaker agora verifica automaticamente se há uma nova versão ao iniciar, exibe o botão **`⬆ Atualizar (vX.Y.Z)`** no cabeçalho com resumo das novidades, valida a assinatura criptográfica Ed25519/Minisign (`.sig`) e baixa, instala e reinicia o aplicativo automaticamente em Windows (`.exe` NSIS) e Linux (`.AppImage`).

## [0.27.0] - 2026-11-01

### Adicionado

- **Mostradores comparativos de duração (`🎵 Música` e `📝 Letra`) no cabeçalho da letra.** Exibe lado a lado a duração real do áudio e o último timestamp cantado da letra sincronizada (`.lrc`), com código de cores (verde quando compatível, amarelo para cobertura `< 50%` e vermelho quando a letra ultrapassa o áudio em `> 5s`) e *tooltips* explicativos, permitindo identificar imediatamente letras de versões estendidas ou ao vivo antes de iniciar o alinhamento.
- **Leitura automática da duração em arquivos de áudio locais (`read_tags.py`).** Ao selecionar um arquivo local (`.mp3`, `.ogg`, `.flac`, `.m4a`, `.wav`, `.mp4`), o USKMaker agora extrai sua duração via `mutagen`, habilitando a filtragem por duração na busca do LRCLIB/NetEase e o alerta pré-geração de tempo incompatível também fora do modo YouTube.

## [0.26.1] - 2026-10-31

### Corrigido

- **Fallback para NetEase Cloud Music em caso de erro HTTP / timeout do LRCLIB.** Quando o servidor do LRCLIB retorna erros de gateway (HTTP 502/503/504) ou sofre timeout de rede, a busca não é mais abortada prematuramente com mensagem de erro; o fallback para a NetEase agora é executado normalmente para resgatar a letra sincronizada.

## [0.26.0] - 2026-10-24

### Adicionado

- **Busca de letra sincronizada (.lrc) na NetEase Cloud Music como fallback.** Quando o LRCLIB não possui a letra ou falha, o app agora consulta a NetEase Cloud Music automaticamente, expandindo drasticamente a taxa de sucesso na obtenção de letras sincronizadas sem necessidade de chaves de API e limpando créditos/metadados nativos do cabeçalho.

## [0.25.5] - 2026-10-24

### Corrigido

- **Fallback automático sem cookies e diagnóstico de banco bloqueado no YouTube.** Ao tentar baixar com a opção de cookies do navegador ativada (ex.: Chrome), caso o navegador esteja aberto e o Windows bloqueie o arquivo SQLite de cookies (`Could not copy Chrome cookie database`), o pipeline agora retenta automaticamente sem cookies para vídeos públicos e exibe mensagem clara instruindo a fechar o navegador ou desligar a opção.
- **Adoção do Pride Versioning 0.3.0 (`PROUD.DEFAULT.SHAME`).** Documentação e badges atualizados seguindo a especificação.

## [0.25.4] - 2026-10-19

### Adicionado

- **Persistência automática da fila, exportação/importação em arquivo (`.json`) e recuperação de falhas (Issue #37).** A fila de músicas agora é salva automaticamente entre sessões (restaurando músicas interrompidas como pendentes ao reabrir o app), conta com botões **"Salvar fila"** e **"Carregar fila"** (`.json`), e permite **"Tentar de novo"** ou **"Editar"** (devolver ao formulário) qualquer item que tenha falhado, sido cancelado ou pulado, além do botão **"Reenfileirar falhas"** em lote.

## [0.25.3] - 2026-10-17

### Corrigido

- **Alinhamento da ponte com `.lrc` do LRCLIB e poda de letras prematuras no CTC.** Quando o `.lrc` concorda na maioria da música mas uma seção deriva mais de `2,0 s` após pausa instrumental, o alinhamento CTC reexecuta restrito pelas janelas do `.lrc`; além disso, letras iniciais presas na cauda da linha anterior antes de silêncio longo (`> 0,8 s`) são podadas.
- **Silabação em inglês e redução de `~` fantasmas em vogais longas.** Expandido o dicionário de palavras dissílabas cantadas (`around`, `over`, `clover`, `tonight`, `away`, `again`, `alone`, `alive`, etc.) e gerúndios coloquiais (`-in'`), limitado o tamanho de sílabas não-finais medidas pelo CTC (`1,20 s`) e descartados blips de 1 frame após lacunas de voz no detector de melisma.
- **Resgate de notas `F` (Freestyle) isoladas e fusão de quebras curtas no meio da frase.** Notas `F` curtas (`<= 3` beats) isoladas entre notas cantadas da mesma frase herdam o tom vizinho (`:`), continuações `~` sem confiança de pitch fundem-se na nota anterior e linhas curtas partidas no meio da frase sem pausa respiratória (`gap <= 0,20 s`) são unidas automaticamente.

## [0.25.2] - 2026-10-17

### Corrigido

- **Retentativa automática e fallback na busca do LRCLIB (HTTP 503).** O cliente do LRCLIB agora realiza até 4 tentativas automáticas com *backoff* progressivo ao receber erros temporários (`HTTP 503`/`502`/`504`/`429`) e faz fallback automático de `/api/get` para `/api/search` antes de desistir, eliminando a necessidade de clicar repetidas vezes no botão de busca.

## [0.25.1] - 2026-10-16

### Adicionado

- **Botão "Exportar MIDI (.mid)" na tela de revisão/edição.** Agora é possível exportar o arquivo `.mid` com as notas e sílabas atuais diretamente na barra superior da tela de revisão, mesmo para pacotes gerados anteriormente sem a opção de MIDI marcada na tela inicial.

## [0.25.0] - 2026-10-14

### Adicionado

- **Exportação de MIDI com letra sincronizada (`.mid`).** Nova opção para gerar arquivos Standard MIDI File Format 0 (solo) e Format 1 (dueto com faixas separadas por cantor) contendo eventos de meta-texto de letra (`0x05`), permitindo importar as notas e letra cantada diretamente em DAWs, sintetizadores ou ferramentas de notação.
- **Detecção automática de refrão com `#PREVIEWSTART` e tags Medley (`#MEDLEYSTARTBEAT`, `#MEDLEYENDBEAT`).** O pipeline identifica repetições líricas e marca o trecho do refrão alinhado ao beat das notas para audição prévia nos menus do jogo e suporte ao modo Medley oficial do UltraStar Deluxe (regradas para intervalos entre 8s e 60s, com omissão de medley em duetos).
- **Cálculo automático de sincronia de vídeo avulso (`#VIDEOGAP`).** Ao carregar vídeos de fundo externos ou adicionais, o app calcula a defasagem temporal exata via correlação cruzada de envelopes de áudio (FFmpeg + librosa), gravando a tag `#VIDEOGAP` no arquivo `.txt`, aplicando compensação no player interno, no exportador de MP4 e no `song.ini` do YARG.
- **Auto-transcrição quando a letra for vazia e detecção em 2 estágios de trechos faltantes.** Agora é possível submeter uma música sem letra: o Whisper transcreve os vocais isolados e o alinhador prossegue com timestamps e separação silábica normais. Durante o alinhamento com letra existente, um analisador em dois estágios (energia RMS em gaps >= 6s confirmado por inferência Whisper) emite alertas caso detecte vocais cantados que possam ter sido omitidos na letra fornecida.
- **Tags de URL da comunidade (`#AUDIOURL`, `#VIDEOURL`, `#COVERURL`).** Preserva as fontes de download e metadados no cabeçalho do arquivo `.txt`.

### Corrigido

- **Importação de módulos nos testes leves do CI.** As dependências pesadas de áudio e IA (`librosa`, `soundfile`, `swift-f0`, `pyphen`) foram convertidas para importação tardia (*lazy*), permitindo que toda a suíte de lógica pura do sidecar rode sem dependências externas em runners enxutos de CI.

## [0.24.4] - 2026-10-12

### Adicionado

- **Botão "Pular música" na fila.** Durante a geração, quando há outra música esperando, o botão interrompe só a música atual, marca como "pulada" e segue para a próxima, sem parar a fila inteira. O Cancelar continua parando tudo. A próxima música começa alguns segundos mais lenta, porque o processo de IA reinicia e recarrega os modelos.

## [0.24.3] - 2026-10-11

### Corrigido

- **Retrocompatibilidade do extrator de pitch com `swift-f0` 0.1.x.** Adicionado fallback para `detect_from_array` quando o ambiente Python possui versões do `swift-f0` anteriores a 0.2.0, prevenindo `AttributeError: 'SwiftF0' object has no attribute 'detect'` na Etapa 6.
- **Compilação e publicação automática dos pacotes Linux no release.** O script `scripts/release.ps1` agora aciona automaticamente o workflow do GitHub Actions para compilar e anexar os pacotes `.deb`, `.rpm` e `.AppImage` ao release publicado.

## [0.24.2] - 2026-10-11

### Adicionado

- **Suporte a arquivos `.ogg` como entrada local.** O seletor de arquivos de áudio local agora aceita `.ogg` diretamente, além de `.mp3`, `.wav`, `.flac`, `.m4a` e `.mp4`. O sidecar normaliza o áudio de entrada para `.wav` via ffmpeg antes da separação e lê metadados e capas embutidas em tags Vorbis (`METADATA_BLOCK_PICTURE` e `COVERART`).
- **Automação de releases locais via script PowerShell.** Script `scripts/release.ps1` (`npm run release`) para compilar o instalador NSIS, gerar checksums SHA256 e publicar no GitHub Releases via `gh` sem consumir cota de CI do GitHub Actions.

### Corrigido

- **Versão do aplicativo incluída no cabeçalho `#CREATOR` dos arquivos `.txt`.** O USKMaker agora grava `#CREATOR:USKMaker v<versao>` (ex.: `#CREATOR:USKMaker v0.24.2`) nos pacotes gerados e salvos pela tela de revisão (fecha #35).

## [0.24.1] - 2026-10-01 (contribuição [@osklu002](https://github.com/osklu002))

### Adicionado

- **Um aviso quando a letra parece de outro idioma que o escolhido.** O idioma é uma preferência salva (português por padrão), então era fácil gerar uma música sueca com o idioma em "English" sem perceber - e o idioma decide o modelo de alinhamento (o sueco tem modelo próprio), a divisão em sílabas e o reconhecimento de voz. O app agora lê a letra e, quando ela parece claramente de outro idioma, avisa embaixo do campo de idioma, com um botão **Trocar para Svenska**; o Gerar e o **Adicionar à fila** perguntam mais uma vez. Funciona sem internet e na hora: escritas não latinas são reconhecidas pelas letras, idiomas de alfabeto latino pelas palavras mais frequentes. Na dúvida não diz nada, e idiomas próximos (dinamarquês/norueguês, tcheco/eslovaco...) nunca avisam um sobre o outro. Conferido em 529 charts feitos à mão (inglês e sueco, mais alguns outros): nenhum aviso falso com o idioma certo selecionado; com o errado (inglês ↔ sueco), sugere o idioma certo para 33 de 35 músicas suecas e 486 de 489 inglesas. `npm test` roda os testes dele (Node 22+).

### Corrigido

- **A capa podia vir de uma coletânea.** "Oskar Linnros - Från och med Du" saiu com a capa de "Absolute Summer Hits 2010". O MusicBrainz lista 13 releases dessa gravação, 9 delas coletâneas de "Various Artists", e o app simplesmente pegava a mais antiga - e uma data só com o ano ("2010") ainda contava como anterior a "2010-05-10", então a coletânea ganhava do single e do álbum do próprio artista. As releases agora são ordenadas: as do próprio artista antes das coletâneas, oficiais antes das retiradas, de estúdio antes das ao vivo (a não ser que a música só exista ao vivo), álbum antes de single antes de EP, e então a mais antiga, com a data parcial valendo como o fim do período. A busca também olha até 100 gravações em vez de 10 - com 10, o álbum original de "Eye of the Tiger" ou de "Dancing Queen" nem estava entre as candidatas. O ano agora é o do primeiro lançamento do álbum, não o da edição escolhida ("Nothing Else Matters": 1991, não a reedição de 2021). O iTunes, a fonte seguinte, também pula resultados de "Various Artists". Conferido em 9 músicas: todas agora pegam o álbum do próprio artista.
- **Começar a próxima música depois de uma geração agora traz as opções de volta.** Quando uma música terminava, o lado direito continuava mostrando o resultado dela, e as opções (idioma, vídeo, formato de áudio...) só voltavam com **Nova música**: colar ou buscar outro link do YouTube, escolher outro arquivo ou trocar entre YouTube e arquivo preenchia o formulário, mas o Gerar usava opções que não estavam na tela. Começar uma música nova pela fonte agora tira a anterior da tela, como o **Nova música**, mas mantendo o que foi digitado. O **Gerar de novo** também não deixa mais a lista de passos da geração anterior na tela.

## [0.24.0] - 2026-10-01 (contribuição [@osklu002](https://github.com/osklu002))

### Adicionado

- **Pacotes para Linux: `.deb`, `.rpm` e AppImage.** Até agora, quem usa Linux precisava compilar o app a partir do código. O build no Linux agora gera os três, e um novo workflow de CI (`build-linux.yml`) os monta a cada push e os anexa aos releases com tag, ao lado do instalador do Windows. O `.deb` e o `.rpm` puxam o ffmpeg da distribuição (o `.rpm` pede `/usr/bin/ffmpeg`, então o `ffmpeg-free` do próprio Fedora basta). Montado no Ubuntu 22.04, o AppImage também roda em distribuições de 2022 para cá. O ambiente de IA é configurado como no Windows, pelo botão **"Configurar ambiente de IA"** (`setup-sidecar.sh`). O README ganhou os passos de instalação no Linux (fecha o #15).
- **Opção "Cookies do YouTube", para vídeos que o YouTube só libera para quem está logado.** Alguns vídeos agora falham com "Sign in to confirm you're not a bot", faça o app o que fizer. Escolha o navegador em que você está logado no YouTube (Firefox, Chrome, Chromium, Brave ou Edge) e os downloads e a leitura dos dados do vídeo passam a usar os cookies do YouTube dele. Desligada por padrão.

### Alterado

- **Músicas em sueco são alinhadas com um modelo sueco.** O alinhador da letra inteira usava um modelo multilíngue para todos os idiomas, cujo alfabeto é só a-z: "å", "ä" e "ö" viravam "a" e "o" antes de alinhar, então "så" e "sa", "för" e "for" eram a mesma coisa para ele. As músicas em sueco agora usam o wav2vec2 sueco do KBLab (`KBLab/wav2vec2-large-voxrex-swedish`), que conhece essas letras - o mesmo modelo que o alinhador pelo Whisper já baixava para o sueco, então nada novo é baixado. Em 7 músicas suecas com charts feitos à mão, nas mesmas faixas de voz: palavras a até 1 s, mediana 0,981 → 1,000 (média 0,947 → 0,982); os 10% de inícios de palavra mais errados 145 → 123 ms fora; fins de palavra 95 → 86 ms fora. O modelo multilíngue errava linhas inteiras por segundos em 2 das 7 músicas, o que o sueco corrige; ele foi pior em 1 delas, e a mediana do início da palavra fica 7 ms menos precisa (44 → 51 ms). A confiança dele também é mais alta: uma música que voltaria ao alinhador anterior (47% das palavras de confiança baixa) agora fica no novo (4%). Se o modelo sueco não carregar, fica o multilíngue. Os outros idiomas não mudam.

- **Músicas em que o novo alinhador fica em dúvida agora usam o alinhador anterior.** Numa terceira amostra de 8 músicas, o alinhador da letra inteira da 0.23.0 errou feio em algumas - "Heart of Glass" ficou com as palavras a 20 s do lugar, na mediana, e o rap rápido de "Super Bass" também saiu errado - enquanto o alinhador anterior, pelo Whisper, dava conta delas. São justamente as músicas em que o próprio novo alinhador marca a maior parte das linhas como de confiança baixa: ordenando por essa fração, 24 músicas de teste se separam limpo, sem nenhuma entre 24% e 43%. Acima de 35% o app agora volta sozinho para o alinhador anterior. Palavras a até 1 s de charts feitos à mão, mediana das 24 músicas: alinhador anterior 0,867, novo alinhador sempre 0,919, novo alinhador com este retorno 0,936.

- **Notas sustentadas agora duram o quanto são cantadas.** O alinhador tende a encerrar cedo uma palavra sustentada - ele para de "ouvir" as letras antes de a voz parar de fato -, então notas longas saíam curtas: palavras que os charts feitos à mão seguram por mais de um segundo terminavam 0,15 s antes, na mediana. A última nota de cada palavra agora acompanha a voz (a leitura de tom) por até 0,4 s, e só quando há espaço antes da palavra seguinte; nunca fica mais curta. Em 24 músicas as notas cobrem bem melhor o tempo cantado (sobreposição com os charts feitos à mão 0,712 → 0,744, e 0,669 → 0,704 numa amostra que não foi usada para ajustar), sem notas `~` a mais.

- **As sílabas dentro de uma palavra agora caem onde são cantadas.** Palavras de várias sílabas eram divididas estimando as fronteiras pelo volume e pelo tom da voz. O alinhador já sabe quando cada letra é cantada, então cada sílaba agora começa onde a primeira letra dela foi alinhada. Inícios de sílaba a até 50 ms dos charts feitos à mão: 0,28 → 0,41, e 0,40 → 0,50 numa amostra que não foi usada para ajustar.

- **Palavras em inglês e sueco são divididas em sílabas com as regras do próprio idioma.** Todo idioma usava o dicionário do português do Brasil, que divide demais as palavras em inglês ("lo-ve"); cada sílaba a mais é uma nota a mais. Medido contra a divisão dos charts feitos à mão de uma biblioteca de ~500 músicas: palavras em inglês divididas igual ao chart 0,78 → 0,85 (e sílabas a mais 13,6% → 0,5%), em sueco 0,89 → 0,91. "gonna", "wanna" e "gotta" são cantados em duas sílabas. Os outros idiomas não mudam.

- **Menos notas `~`.** Uma sílaba agora precisa durar pelo menos 0,8 s (antes 0,45 s) para poder virar notas de continuação `~`. Com a nova divisão silábica, o `~` tinha subido para cerca de 9% das notas contra 3,6% nos charts feitos à mão; agora fica em cerca de 4,7% (6,9% nas músicas que não foram usadas para ajustar), sem mudar a precisão das notas.

### Corrigido

- **Músicas com acento no artista ou no título não apareciam no UltraStar Deluxe.** O UltraStar Deluxe 2026.8.1 (o Flatpak) ignora calado a música cuja pasta ou arquivo tem letra fora do ASCII - nada no log, nem com `-Debug`; um trace de acesso a arquivos mostrou que ele nem abre a pasta. "Oskar Linnros - Från och med Du" não aparecia; renomeada para ASCII, carregou. Os nomes de pasta e de arquivo agora levam letras simples: "Från" vira "Fran", "Açaí" "Acai", "Ø" "O", "ß" "ss", e o apóstrofo curvo vira reto. O `#TITLE` e o `#ARTIST` dentro do `.txt` continuam com acento, então o jogo mostra o título de verdade. Pacotes gerados antes disto ficam com a pasta antiga; gerar uma dessas músicas de novo cria, ao lado, uma pasta nova com o nome simples.
- **"Não consegui ler os dados do vídeo" nunca dizia o motivo.** A leitura engolia qualquer erro. Agora avisa quando o YouTube pede login (e sugere ligar a opção de cookies) ou quando não deu para ler os cookies do navegador.
- **Downloads do YouTube logado falhavam com "The page needs to be reloaded".** O yt-dlp resolve os desafios JavaScript do YouTube com o Deno mais um pacote pequeno, o `yt-dlp-ejs`, que o setup nunca instalava. Agora o yt-dlp é instalado (e atualizado) como `yt-dlp[default]`, que o inclui. Achado com a nova opção de cookies: o mesmo vídeo passou assim que o pacote entrou.
- **No Linux, o Deno que o setup instala nunca era usado.** O yt-dlp precisa de um runtime JavaScript para o YouTube, e sem ele o YouTube recusa mais pedidos. O setup põe o Deno na pasta `bin` do app, mas essa pasta só entrava no `PATH` junto com um ffmpeg embutido, que no Linux normalmente não existe. Agora ela entra sempre que existe.
- **"Gerar de novo" agora mostra as opções antes.** Antes começava na hora com uma cópia da geração anterior, opções incluídas, então uma opção trocada no meio (por exemplo, ligar os cookies do YouTube) era ignorada sem aviso. Agora a música volta para o formulário (link ou arquivo, letra, título, artista, idioma) e a tela sobe; confira as opções e aperte Gerar.
- **Os botões de ler os dados do vídeo e de buscar a letra mostram um indicador enquanto trabalham.** A consulta pode levar alguns segundos (mais com os cookies do YouTube), e o botão só mudava o texto, parecendo travado.
- **"Abrir pasta" no AppImage não entrega mais ao gerenciador de arquivos o GTK do próprio AppImage.** O lançador do AppImage exporta caminhos para as bibliotecas GTK que ele leva junto, e todo programa que o app inicia as herda - inclusive o gerenciador de arquivos que o `xdg-open` abre, que carregaria essas bibliotecas no lugar das do sistema. O app agora remove essas variáveis antes de abrir uma pasta; fora do AppImage nada muda.

## [0.23.2] - 2026-10-01 (contribuição [@osklu002](https://github.com/osklu002))

### Corrigido
- **A janela não trava mais ao buscar dados do YouTube, ler tags de áudio ou baixar complementos.** Esses passos rodavam síncronos na thread principal da interface gráfica. Agora rodam assincronamente em segundo plano (`tokio::process`), mantendo a janela responsiva o tempo todo.

## [0.23.1] - 2026-09-30

### Corrigido
- **Versão do instalador Windows e Tauri alinhada para publicação no Winget.** Corrige a versão em `tauri.conf.json` e `Cargo.toml` para coincidir com a versão do app e garantir o pacote correto no Winget.

## [0.23.0] - 2026-09-30 (contribuição [@osklu002](https://github.com/osklu002))

### Alterado

- **A letra agora é alinhada ao áudio de uma vez, e não a partir do que o Whisper ouviu.** Até aqui, o alinhamento partia da transcrição do próprio Whisper e só usava a letra real para preencher o que ele não reconheceu - então, quando o Whisper entendia errado um refrão, ou um coro tomava a frente, a letra não tinha como corrigir. O novo alinhador encaixa a letra inteira no vocal numa passada só (um modelo de forced alignment MMS): toda palavra recebe um lugar medido na música e a ordem da letra é garantida. Medido contra charts feitos à mão, nos mesmos vocais separados, em duas amostras de 8 músicas (inglês e sueco): palavras a até 1 s do chart subiram de 0,867 para 0,966 e de 0,883 para 0,919; o erro típico de início caiu de 95 ms para 49 ms e 84 ms. No pior caso encontrado ("Nothing Else Matters") o caminho antigo punha quase toda palavra 39 s adiantada sem avisar nada. Também é bem mais rápido: a etapa de alinhamento leva segundos em vez de um minuto. Letras em outro alfabeto (japonês, coreano, russo...) continuam automaticamente no alinhamento pelo Whisper de antes.

- **Linhas em que o alinhador não tem certeza ficam marcadas para revisão.** Cada linha recebe uma confiança do próprio alinhador; nas músicas de teste, as linhas marcadas como de confiança baixa contêm 85% das linhas que de fato estavam fora. Elas aparecem em vermelho na revisão (e o "pular para a próxima marcada" para nelas), a tela de resultado avisa quando mais de 10% da música está nessas linhas, e são elas que decidem quando os resgates (voz principal isolada, 2ª separação) rodam.

### Corrigido

- **Numa fila, a primeira música num idioma diferente do da anterior falhava.** O erro era `'50359' is not a valid task`. O modelo de reconhecimento fica carregado entre as músicas da fila e, quando o idioma mudava, a biblioteca de onde ele vem refazia a configuração com um número interno onde esperava a palavra "transcribe". Agora o app sempre diz "transcribe" explicitamente, e o idioma pode mudar à vontade entre as músicas. Achado num lote de músicas em inglês seguidas de músicas em sueco: todas as suecas falhavam.

- **Palavras sustentadas saíam como `you~~~`, com várias notas `~` no mesmo tom.** A nota `~` existe para acompanhar a melodia quando o tom muda durante uma sílaba longa, mas falhas curtas na voz soprosa ou em falsete também partiam a sílaba, e cada pedaço virava mais um `~` exatamente no mesmo tom. Agora esses pedaços são juntados à nota anterior (só quando o tom e o tipo de nota são iguais e a pausa é menor que um quarto de segundo; fim de palavra e quebra de linha nunca são juntados). Em "a-ha - Take On Me", as notas `~` caíram de 14,6% para 9,2% do total (o chart feito à mão tem 4,0%); nas outras músicas a mudança foi de 0 a 1,7 ponto. As notas `~` que mudam de tom ficam exatamente como antes.

## [0.22.0] - 2026-09-29 (contribuição [@osklu002](https://github.com/osklu002))

### Adicionado
- **Suporte a Linux & Tauri v2**: Migração para a versão 2 do Tauri e adição de camada de plataforma Linux (abertura de pastas, paths). Novo script `setup-sidecar.sh` gerencia o ambiente virtual no Linux.
- **Suporte a Placas de Vídeo AMD (ROCm)**: A inicialização detecta GPUs AMD, define Whisper Medium como padrão para esse hardware e utiliza caches CTranslate2 apropriados.
- **Internacionalização (i18n) do Sidecar**: Os logs da pipeline de inteligência artificial agora são traduzidos acompanhando o idioma escolhido no frontend da interface gráfica.

### Corrigido
- **Sincronia de Tempo no Alinhamento**: Agora o desvio de tempo permite compensação em até 15 segundos no aquivo `.lrc`, desde que confirmado diretamente pela faixa vocal.
- **Problema do Excesso de Notas Freestyle (swift-f0)**: O cálculo de confiança de tom foi reajustado para `0.55` após as mudanças internas da v0.2 do `swift-f0`, evitando que a maior parte da música se torne cantos não pontuados.
- **Anomalias de Oitava no Pitch**: Notas pontuais que se distanciavam mais de 18 semitons da melodia agora são inteligentemente *dobradas* para o registro local correto, mantendo a afinação sem quebrar visualmente o pacote.
- **Relógio de Áudio da Revisão**: O áudio na revisão agora utiliza a Web Audio API, solucionando eventuais dessincronias do relógio padrão no navegador interno do app.
- **Portabilidade dos Testes**: Diversos testes que dependiam do FFmpeg para Windows agora foram reescritos sem `C:\`, impedindo a quebra do CI no Mac/Linux.

## [0.21.3] — 2026-09-25 (contribuição [@DJ-Joel](https://github.com/DJ-Joel))

### Corrigido

- **Gerar uma música de novo sobrescrevia sem aviso um pacote pronto e corrigido à mão.** A pasta do pacote leva o nome do artista e do título, então uma segunda geração da mesma música cai na mesma pasta e reescreve o `.txt` - com todas as correções feitas na tela de revisão - sem perguntar nada e sem guardar cópia. Achado numa revisão do projeto. O app agora pergunta antes, uma vez pela leva inteira, nomeando as músicas que já estão prontas. E, como rede para uma pergunta respondida sem ler, uma geração numa pasta pronta primeiro copia o `.txt` e o `song_data.json` para `.bak`; se a cópia não puder ser feita, nada é gerado e nada é sobrescrito. `.bak` de propósito: o jogo só lê `.txt`, então a cópia não aparece como música repetida, e a limpeza dos auxiliares não mexe nela. Guarda uma cópia só - a versão de logo antes da última geração.

- **Uma falha ao Salvar na tela de revisão jogava fora todas as alterações não salvas.** A tela tinha um único estado de erro, e mostrá-lo trocava o editor inteiro por uma caixa de erro cujo único botão era "Voltar" - certo quando o pacote não carrega, errado quando o SALVAR falha, porque o que some são justamente as alterações que acabaram de ser recusadas. Conferido fazendo um salvamento falhar de propósito: antes o editor sumia; agora o erro aparece acima do editor intacto, diz que nada foi perdido, e basta apertar Salvar de novo. O mesmo vale para refazer o vídeo.

- **A etapa de pitch relia a faixa de voz inteira uma vez para cada palavra.** Cada palavra precisa de cerca de meio segundo de áudio, e cada uma abria e decodificava o stem inteiro - uns 40 MB numa música de quatro minutos, de 150 a 400 vezes por geração. Agora lê só o trecho da palavra. Medido: 300 leituras do arquivo inteiro levaram 29 s, 300 leituras do trecho 0,05 s; com o swift-f0 de verdade sobre 152 palavras, 7,4 s viraram 0,7 s, com dados de pitch idênticos byte a byte em todas as palavras. No "Cuts You Up" do próprio usuário (351 palavras) a etapa inteira levou 22 s. Nada muda no resultado; é tempo devolvido em toda música.

- **Um único tempo de palavra errado podia arrastar o resto de um trecho para fora do lugar, e depois escondê-lo.** A etapa que arruma as sobreposições de 1 beat criadas pelo arredondamento não tinha limite: quando uma nota chegava do alinhamento muito fora de ordem, ela empurrava todas as notas seguintes para depois dela e esmagava cada uma em um beat só - e, com tudo empurrado em ordem, a checagem de sobreposição ao Salvar não tinha mais nada para avisar. Rodando o código real, um tempo 400 beats atrasado mexeu em 4 das 7 notas em volta. O arredondamento nunca põe uma nota ANTES da anterior (ele mantém a ordem), então esse caso agora é reconhecido como erro do alinhamento e não de arredondamento: as duas notas ficam exatamente onde estão, o log diz quais são, e a checagem de sobreposição da tela de revisão aponta para elas ao salvar. Todo caso real de arredondamento se comporta como antes - conferido contra o código antigo em 20.000 músicas aleatórias, com resultados idênticos.

## [0.21.2] — 2026-09-21 (contribuição [@DJ-Joel](https://github.com/DJ-Joel))

### Corrigido

- **Uma atualização de biblioteca derrubou toda geração na etapa de pitch.** "Falha ao gerar o pacote: SwiftF0.__init__() got an unexpected keyword argument 'confidence_threshold'". O swift-f0 estava preso só por um piso (`>=0.1.2`), então uma passada rotineira do setup trouxe a 0.2.0 - que quebrou a API em TRÊS pontos de uma vez, e não no único que o erro mostra: o construtor deixou de aceitar os parâmetros de análise, o `detect_from_array` virou `detect`, e o campo `voicing` sumiu de vez. O `pipeline/pitch.py` agora está na API 0.2.x e decide sozinho o que é vozeado, comparando a confiança com o mesmo limiar de 0.85 que a versão antiga aplicava por dentro. Conferido em vez de suposto, com as duas versões instaladas lado a lado e o mesmo áudio: num sinal parecido com voz (série harmônica com vibrato) a 0.2.0 concorda com a 0.1.2 em 124 dos 125 quadros nesse limiar, com diferença mediana de 1,3 Hz no F0 - ou seja, a calibragem continua valendo. Num seno PURO as duas divergem muito, com a 0.2.0 bem menos confiante num tom artificial, o que é bom saber mas não é canto. A dependência passa a ter teto `<0.3`, pra próxima quebra aparecer como instalação recusada e não como geração falhada, e pede o extra `[audio]`: a lib IMPORTA o `soxr` pra reamostrar nosso vocal de 44,1 kHz para os 16 kHz em que o modelo roda, mas só o declara como extra - até agora ele vinha por sorte, de carona no librosa. Mesma armadilha do audioread já registrada aqui. Relatado pelo usuário.

- **O setup passa a instalar o Deno, o runtime de JavaScript que o yt-dlp precisa para o YouTube.** Os downloads começaram a imprimir "No supported JavaScript runtime could be found ... YouTube extraction without a JS runtime has been deprecated, and some formats may be missing". O YouTube entrega desafios em JavaScript e o yt-dlp os resolve rodando um script solucionador num runtime SEPARADO, que ele chama por fora - então manter o próprio yt-dlp em dia, coisa que o app já faz a cada abertura, não resolve nada aqui. Hoje custa formatos; "deprecated" quer dizer que um dia vai custar o download inteiro. O Deno é o runtime que o yt-dlp habilita por padrão, e vai para a mesma pasta `bin` do ffmpeg embutido, que o sidecar já coloca na FRENTE do PATH antes de qualquer download - então não há flag para passar nem mais nada para ligar. Não-fatal como o resto das ferramentas embutidas: se o download falhar, gerar continua funcionando exatamente como antes. Quem já tem o app instalado pega isso pelo botão **Atualizar ferramentas de IA**; não precisa reinstalar. Relatado pelo usuário.


## [0.21.1] — 2026-09-13

### Corrigido

- **GPUs RTX 40-series (Ada Lovelace, sm_89) estavam sendo ignoradas e caindo para a CPU.** A checagem de compatibilidade do PyTorch exigia que a capacidade da placa estivesse listada textualmente nos kernels pré-compilados (`torch.cuda.get_arch_list()`). Como o PyTorch frequentemente omite os binários explícitos da sm_89 para economizar espaço (já que a placa roda os kernels da Ampere perfeitamente), placas modernas acabavam bloqueadas preventivamente pela checagem. A validação agora exige apenas que a GPU seja igual ou mais nova que a placa mais antiga suportada.

## [0.21.0] — 2026-09-13 (contribuição [@DJ-Joel](https://github.com/DJ-Joel))

### Adicionado

- **Exportação de vídeo de karaokê (.mp4).** Uma opção nova renderiza um vídeo de karaokê a partir do pacote pronto: a letra na tela, cada sílaba preenchendo no ritmo da música, sobre a capa ou uma imagem de fundo. Traz junto um workflow do GitHub Actions que monta o instalador do Windows, para dar para testar uma alteração sem ter Rust + Node + Python instalados na máquina de quem testa.
- **Refazer o vídeo depois de corrigir o alinhamento, sem reprocessar a música.** A tela de revisão salvava os tempos corrigidos e reescrevia o `.txt`, mas deixava o `.mp4` com os tempos ANTIGOS, sem nada avisando. Aplicar um ajuste de meio segundo exigia rodar Demucs e WhisperX de novo - minutos de IA para refazer um passo que não depende de IA nenhuma. Tudo o que o vídeo precisa já está na pasta depois de uma geração, então agora ele é refeito a partir do `song_data.json` em segundos. Também disponível como `scripts/rebuild-karaoke-video.ps1`.
- **"Buscar informações" lê artista, título e duração de um link do YouTube**, antes de gerar, para conferir os campos em vez de digitá-los. A duração real da música agora também decide QUAL conjunto de letras sincronizadas usar, em vez de confiar no "melhor palpite" do LRCLIB. Inclui o `update_ytdlp.py`, que mantém o yt-dlp atualizado sozinho - ele envelhece rápido, e uma cópia velha é o motivo usual de um download começar a falhar do nada.
- **Placa de vídeo boa passa a usar o modelo de reconhecimento maior.** O "auto" lê a VRAM disponível e escolhe o `large-v3` quando há folga (6 GB ou mais), seguindo no `medium` nos outros casos. Mais precisão para quem tem GPU boa sem precisar pedir, e nenhum risco de estourar a memória de uma placa modesta - uma correção não pode piorar quem já estava funcionando.
- **As letras sincronizadas agora são encontradas automaticamente quando a primeira consulta volta sem elas.** O endpoint de "melhor palpite" do LRCLIB devolve um registro só, que às vezes não traz letra sincronizada nenhuma; agora o app cai para uma busca de verdade e escolhe um resultado cuja duração bate com a música.
- **Botão "Atualizar ferramentas de IA" no cabeçalho do app.** Atualizar as bibliotecas de IA exigia achar e rodar o `setup-sidecar.ps1` na mão. O botão reaproveita o mesmo comando do setup (o script é idempotente), transmite o log de progresso ao vivo e só aparece quando o ambiente está saudável — enquanto o ambiente estiver incompleto, o botão original "Configurar ambiente de IA" continua dando conta. Fica desabilitado enquanto uma música está sendo gerada.

- **Conferir os tempos da letra de ouvido e aprová-los como fonte principal.** A letra sincronizada do LRCLIB é o palpite de um terceiro: pode ser de outra gravação, e uma única linha dentro de um arquivo no mais correto pode simplesmente estar errada - comprovado no "Ministry - Effigy (Im Not An)" do próprio usuário, onde as linhas 1-3 e 7-34 estavam certas e as linhas 4-6 vinham cerca de quatro segundos atrasadas, ou seja, nenhum deslocamento global consertaria. A tela de revisão ganhou a tabela **Tempos da letra**: cada linha do `.lrc` do pacote ao lado do tempo que a IA de fato MEDIU naquela linha, com as divergências marcadas - as linhas que valem uma escuta são apontadas, em vez de procuradas. No Effigy ela marcou exatamente as três linhas que o usuário já tinha achado de ouvido, entre 34. Cada tempo toca a partir de um segundo antes da sua linha, e o mesmo botão para a reprodução. Os tempos corrigidos são gravados em **Salvar como aprovada**, em `%LOCALAPPDATA%\USKMaker\approved-lyrics` - fora da pasta da música de propósito: apagar ou gerar a música de novo não pode jogar fora um trabalho que alguém fez com o ouvido. Reabrir a tabela traz tudo de volta preenchido, casado pelo TEXTO da linha e não pela posição, então um `.lrc` rebuscado não desloca as correções para as linhas erradas. O arquivo também guarda a duração do áudio conferido e avisa quando outra gravação é carregada depois.
- **Uma letra aprovada manda em todo o resto do pipeline.** A partir daí, "Buscar letra" usa a versão aprovada sem consultar o LRCLIB, o aviso antes de gerar sobre a letra não caber no áudio é pulado, e o sidecar reconhece a marca de aprovação e recua: sem checagem de duração, sem piso de reconhecimento, e os inícios de linha aprovados entram como âncoras fixas por cima do que o Whisper ouviu. Todas as defesas do `align.py` existem porque o palpite de um terceiro pode ser de outra gravação; um início de linha que uma pessoa conferiu NESTA gravação não é palpite, e desconfiar dele seria trocar uma medida humana por uma heurística. Como o início de cada linha e o da linha seguinte passam a ser fatos, o passe de realinhamento só pode procurar entre os dois - não consegue mais largar uma frase nove segundos longe de onde ela é cantada, que é exatamente o que fazia antes. Medido no Effigy do usuário depois de aprovar: os 34 inícios de linha são dele, e sobra uma palavra estimada em 349.
- **"Gerar de novo" devolve uma música pronta ao formulário principal.** O formulário é limpo depois de gerar, então repetir uma música significava caçar o link do YouTube outra vez e redigitar o nome - a primeira coisa de que se precisa logo depois de aprovar os tempos corrigidos. Um botão na tela de revisão agora preenche o formulário de volta. O link não é guardado em lugar nenhum de propósito, mas o yt-dlp o imprime no log do processo, que fica na pasta do pacote, e é de lá que ele é recuperado; quando não dá (origem em arquivo local, ou auxiliares apagados) o nome é preenchido e a mensagem pede para colar o link.

- **Manter as vozes de apoio e as harmonias no karaokê.** O Demucs tira TODA voz do instrumental, harmonias inclusive - e em muita música, especialmente o synth-pop dos anos 80 para o qual isto é usado, o arranjo vocal é metade do que faz a música soar como ela é. O app já baixa um segundo modelo que distingue a voz PRINCIPAL das vozes de apoio, mas ele só servia para ajudar o alinhamento, e o stem de apoio que produzia era jogado fora. A opção nova **Manter as vozes de apoio** guarda esse stem e o soma de volta ao instrumental, de modo que só a voz principal sai. Testado numa música real antes de qualquer linha ser escrita: as harmonias voltaram sem nenhum resquício do vocalista principal, e no nível natural delas, sem precisar recuar. É opt-in, porque custa uma separação a mais, e precisa do Backtrack ligado - é ele que faz o instrumental ser o áudio do pacote. Não-fatal do começo ao fim: se a segunda separação falhar por qualquer motivo, o pacote sai com o instrumental de sempre e avisa. A mistura passa `normalize=0` de propósito - por padrão o misturador do ffmpeg divide cada entrada pelo número de entradas, o que baixaria toda música cerca de 6 dB sem ninguém pedir; conferido misturando um stem SILENCIOSO e medindo a saída exatamente no nível original. Pedido do usuário.

### Corrigido

- **A letra sincronizada era escolhida por um campo de metadado que o LRCLIB muitas vezes tem errado, e depois era jogada fora.** O app escolhia um registro comparando o `duration` declarado com a música, mas esse campo é preenchido por colaboradores e pode simplesmente ser falso. Caso real (2026-09-06, "Peter Murphy - Cuts You Up"): o registro 19409675 declara 254,8 s — batendo quase exatamente com a gravação — e carrega uma letra que vai até 5:12. O sidecar então a recusava corretamente (`lrc_duration_mismatch`) e o alinhamento seguia só com a IA; o resultado colocou 17 linhas de letra em oito segundos e deixou um buraco de 63 segundos no meio da música. Agora os candidatos são julgados pelos timestamps de DENTRO do arquivo — a última linha que de fato tem texto — com a mesma regra e as mesmas margens do sidecar, e um que cabe na gravação ganha de um cujo metadado só parece certo. Os tempos dentro do arquivo não mentem; o número ao lado dele, sim.
- **Só dava para descobrir que a letra não cabia depois de três minutos de processamento.** A checagem que a rejeita existia só no sidecar, então rodava durante o alinhamento — muito depois de ainda haver algo útil a fazer. Agora a mesma checagem roda também ao apertar Gerar, dizendo os dois tempos ("a letra sincronizada vai até 5:07, mas esta gravação tem 4:14") e deixando você parar e trocar a letra. A checagem do sidecar continua igual, como rede final.
- **A letra saía cerca de três segundos adiantada no vídeo de karaokê, em toda linha, a música inteira.** No formato de legenda ASS, as durações de karaokê são relativas ao instante em que a linha APARECE, não ao relógio da música. Como cada linha aparece antes para dar tempo de ler, o preenchimento inteiro começava adiantado exatamente esse tanto - um deslocamento constante em todas as linhas. Corrigido com a pausa idiomática `{\k}` vazia, que consome o tempo de leitura sem pintar nada. O `.txt` do jogo esteve certo o tempo todo; era só o vídeo.
- **Placas da série RTX 50 baixavam 2,5 GB de CUDA e mesmo assim rodavam na CPU.** A Blackwell (sm_120) só ganhou kernels a partir do CUDA 12.8, e o setup instalava um build cu126 fixo. O pipeline caía corretamente para a CPU em vez de quebrar, então nada parecia errado - só inexplicavelmente lento. Agora o setup lê a compute capability real da placa pelo `nvidia-smi` e escolhe o cu128 de 12.0 para cima, deixando toda placa mais antiga exatamente no caminho de antes.
- **Palavras saíam coladas no vídeo - "missyou", "beenlonelysince", "Oh,and".** Pela convenção do formato do pacote, o espaço que separa duas palavras fica grudado na ÚLTIMA nota da palavra, e essa nota pode ser uma continuação de melisma cujo texto é um til mais um espaço. Descartar a nota de continuação levava o espaço junto. O til em si é notação de pitch e nunca é exibido; o espaço ao lado dele é texto de verdade.
- **Um download do YouTube que falhava mostrava a linha de comando crua em vez do motivo.** O yt-dlp escreve a causa real numa linha `ERROR:` enterrada no meio de dezenas de outras, e o usuário recebia um `CalledProcessError` com o comando inteiro enquanto o "HTTP Error 403: Forbidden" ficava escondido na saída. Agora a mensagem real é extraída e virada em algo acionável - inclusive que um 403 costuma ser temporário e vale tentar de novo.
- **O setup podia morrer na hora para quem tem nome de usuário do Windows com duas palavras.** O passo que protege o torch entrega ao uv um arquivo de constraints guardado no `%TEMP%`, e o uv QUEBRA o valor de `--constraints` em espaços — então `C:\Users\John Smith\AppData\Local\Temp\...` chegava lá como `C:\Users\John` e a execução terminava com "File not found", derrubando o setup inteiro. MEDIDO em 2026-09-05: `-c`, `--constraints`, `--constraints=VALUE` e a variável de ambiente `UV_CONSTRAINT` quebram o valor; só o `-r` sobrevive a um caminho com espaço. Agora o setup passa o nome curto 8.3 do caminho (`C:\Users\JOHNSM~1\...`), que nunca tem espaço. Quando os nomes 8.3 estão desativados no volume, ele simplesmente não atualiza em vez de chutar — o mesmo fallback seguro que já existe quando não dá para ler a versão do torch instalado, pela mesma regra: ficar desatualizado é melhor que perder a GPU, e os dois são melhores que um setup que morre.
- **O torchcodec nunca conseguia carregar, em máquina nenhuma.** Ele vem junto do torch 2.8 e é o que o torchaudio e o pyannote usam para decodificar áudio, mas precisa das bibliotecas *compartilhadas* do FFmpeg — e o ffmpeg embutido é um executável único, autocontido, sem nenhuma biblioteca ao lado. Toda execução falhava nas quatro versões de FFmpeg que ele tenta e deixava um aviso barulhento no log. Eram duas coisas. O setup agora instala as sete bibliotecas compartilhadas do FFmpeg 7.1.1 junto do ffmpeg embutido (versão 7 de propósito: o torchcodec 0.7.0 só traz loaders para FFmpeg 4-7, e mesmo o 0.10.0 para no 8 — um build "mais recente" do FFmpeg 9 é inútil aqui). E o sidecar agora registra essa pasta com `os.add_dll_directory`, porque desde o Python 3.8 o Windows NÃO procura no PATH as dependências de uma DLL e o torchcodec só passou a cuidar disso sozinho na 0.10.0 — ou seja, as bibliotecas podiam estar na pasta certa e continuar invisíveis. São sete arquivos, não seis: o `avfilter-10` puxa o `postproc-58`, que a mensagem "or one of its dependencies" nunca diz qual é. Inofensivo enquanto os decodificadores antigos existirem; deixa de ser quando o whisperx for para o torch 2.9+ e eles sumirem.
- **Rodar o setup de novo não atualizava absolutamente nada.** As dependências são declaradas com piso (`>=`), e o `uv pip install` sem `--upgrade` só confere se o que já está instalado satisfaz o pedido, e sai — então rodar o setup de novo imprimia "Audited N packages" e deixava o usuário congelado nas versões do dia em que instalou pela primeira vez, para sempre, sem nenhum aviso de que o comando que ele rodou para "atualizar" não atualiza. Agora o setup atualiza, mas antes congela o torch instalado num arquivo de constraints: o `--upgrade` sozinho deixaria o `torch~=2.8.0` do whisperx aceitar um futuro 2.8.1 de CPU vindo do PyPI e custaria a GPU do usuário em silêncio — a mesma falha do relato do RTX 5080. Se não der para ler as versões instaladas, nada é atualizado: o comportamento anterior é o fallback seguro.
- **A mensagem de instalação do torch dizia sempre "CUDA cu126", mesmo instalando o cu128.** O rótulo era fixo e nunca olhava o índice escolhido poucas linhas acima, o que fazia a correção da RTX 50 parecer que não tinha pegado. O rótulo agora é derivado do índice escolhido, então mensagem e download não podem divergir.

- **O "Buscar dados do vídeo" comia o parêntese que fecha o nome da música.** A limpeza do título tira pontuação de sobra das duas pontas, e a lista de caracteres incluía parênteses e colchetes - então `Ministry - Effigy (Im Not An)` chegava ao formulário como `Effigy (Im Not An`, e seguia assim para a consulta ao LRCLIB, para o nome da pasta e para o `.txt` gerado. Agora um parêntese de ponta só sai quando não tem par no título, que é a cara de uma casca de verdade; `(Official Video)` e `[HD]` continuam saindo como antes. O teste que deveria cobrir isso ("Until Death (Us Do Part)") só conferia se o miolo sobrevivia, e por isso passou verdinho o tempo todo - agora compara a string inteira, e doze casos foram acrescentados em volta: com o código antigo, nove deles falham. Relatado pelo usuário. Também acrescenta a grafia britânica "Visualiser" à lista de ruído.

- **Os avisos de validação do alinhamento saíam em português com o app em inglês.** "Sobreposição entre nota 240 (fim=3024)..." - a frase era montada dentro do `rust-core`, um crate que não conhece o idioma da interface e não deveria conhecer. Agora ele devolve as sobreposições como DADOS (quais notas, em quais beats) e o app escreve a frase no idioma em uso, de modo que o texto em português continua idêntico byte a byte e quem usa em inglês finalmente lê em inglês. Relatado pelo usuário.

- **Aprovar os tempos de uma música não fazia a tabela parar de apontar as mesmas linhas.** Cinco correções digitadas, salvas e usadas - e o pacote seguinte apontava quatro das mesmas linhas. Os tempos foram aplicados certos; quem lia errado era a tabela. A coluna "A IA ouviu em" deveria ser a leitura PRÓPRIA da IA sobre onde a linha começa, mas com um tempo aprovado em uso é a ela que se DIZ onde a linha começa - leitura própria não existe mais - e a coluna caía calada na palavra SEGUINTE da linha. No "Nick Heyward - Tell Me Why (Extended Remix)" do usuário, 63 dos 65 inícios de linha vinham do arquivo aprovado, então quase toda linha podia acusar uma diferença que nunca foi divergência: "Blue eyes" mostrava "+2,5" porque é ali que a IA mediu a palavra *eyes*, 2,5 s depois do início que o usuário tinha definido. Outras duas linhas nunca teriam como sair da lista - o .lrc tem 65 linhas e o chart 63, porque as linhas de vocal de apoio entre colchetes não entram na letra, e por isso ficam em "sem par" em toda geração futura. Uma linha sobre a qual o usuário já decidiu - tempo digitado, ou ouvida e marcada como certa - agora fica RESOLVIDA e para de ser apontada, e essas marcas viajam dentro do arquivo aprovado, casadas pelo texto da linha e não pelo número dela. A diferença continua visível, e agora avisa quando o início da linha veio do arquivo aprovado em vez do áudio, porque um vão grande ali ainda pode indicar início adiantado. Relatado pelo usuário.

- **Gerar a mesma música uma segunda vez na mesma pasta morria, com os intermediários mantidos.** "Falha ao gerar o pacote: Command '[...ffmpeg.exe, -y, -i, ...video.wav, -vn, ...video.wav]'" - o mesmo caminho como entrada E saída, o que o ffmpeg recusa de saída ("cannot edit existing files in-place"). O download do vídeo grava o arquivo como `video.<ext>` e depois extrai o áudio ao lado, como `video.wav`. Numa segunda geração o yt-dlp encontra o vídeo já baixado e não mexe nele, então o `video.wav` - escrito pela geração ANTERIOR - é o `video.*` mais recente da pasta, e era ele que virava "o vídeo" de onde extrair o áudio. Só aparece quando os intermediários são mantidos, e por isso ficou escondido até o botão novo "Gerar de novo" tornar comum repetir uma música na mesma pasta. O `.wav` agora fica de fora dos candidatos: ele é o arquivo que o app escreve, não um que o yt-dlp produziu. Relatado pelo usuário.

### Alterado

- **O alarme de "reconhecimento baixo" parou de gritar à toa.** Esse aviso conta só o que o Whisper reconheceu sozinho, então não enxerga o realinhamento nem a letra sincronizada — limitação que o próprio código já registrava ("o realinhamento salva, mas o word-recall não sabe disso"). MEDIDO em 2026-09-06 em três músicas do próprio usuário, todas com reconhecimento parecido: Peter Murphy 55% com o `.lrc` RECUSADO deu 38% de palavras estimadas; Killing Joke 53% com o `.lrc` aceito deu **0%**; Ministry 59% com o `.lrc` aceito deu **0,3%**. O número do reconhecimento quase não previu a qualidade — o `.lrc` caber na gravação previu tudo — e mesmo assim as três levaram o mesmo susto vermelho. Quando o `.lrc` foi aceito, semeou inícios de linha de fato e menos de 5% das palavras ficaram estimadas, a mensagem agora é uma nota tranquila dizendo isso. O aviso vermelho continua igual em todo o resto, e esse é o ponto: um aviso que dispara em pacote bom ensina o usuário a ignorá-lo, e aí ele não vale nada no pacote quebrado.
- **Quando o reconhecimento fica ruim, a letra sincronizada passa a mandar nos inícios de linha.** Abaixo de 60% de recall medido - a fração da letra que o WhisperX de fato reconheceu, contada antes de qualquer realinhamento - o `.lrc` deixa de só preencher vãos e assume onde cada linha começa. Acima desse piso as âncoras medidas continuam ganhando, porque quando o reconhecimento está bom elas são mais precisas que qualquer arquivo externo.
- **O `scripts/setup-sidecar.ps1` passou a ser escrito em inglês** (comentários e mensagens de tela), e suas notas históricas usam datas `AAAA-MM-DD`, sem ambiguidade. Nenhum código mudou — verificado comparando o fluxo de tokens das duas versões.

## [0.20.0] — 2026-08-12

### Adicionado

- **Formato do áudio (OGG/MP3) e teto de resolução do vídeo baixado, configuráveis.** Antes o áudio de todo pacote saía sempre em OGG e o vídeo (quando incluído) baixava na melhor resolução disponível, sem limite (podia vir 4K). Agora dá pra escolher MP3 como formato — aplica em todo áudio gerado (pacote principal, faixas separadas e export YARG) — e limitar a resolução do vídeo, com **1080p como novo padrão** (quem não mexer na config passa a baixar vídeo mais leve; formato de áudio continua OGG por padrão). Pedido de usuário.
- **Notas Rap/GoldenRap na tela de revisão**, distintas de Freestyle (cantos quadrados na visualização pra diferenciar). **Botão "+ Nota" (atalho `N`)** para criar uma nota manualmente na posição do marcador de tempo, respeitando a ordem cronológica. **Piano roll lateral tocável**, sincronizado com a nota selecionada — referência de pitch durante a revisão. **Corrigido:** mover/redimensionar notas pelo teclado (setas/Shift+setas) com um grupo multi-selecionado só mexia numa nota — agora mexe no grupo inteiro, igual o arraste já fazia. Contribuição de [@mur1nu](https://github.com/mur1nu) ([PR #14](https://github.com/walterfr/UltraStarKaraokeMaker/pull/14)).

## [0.19.0] — 2026-08-08

### Adicionado

- **Trocar o tipo de nota (Normal/Golden/Freestyle) em lote, pro grupo selecionado.** Antes só dava pra mudar nota por nota. Contribuição de [@angelrdgzrivero](https://github.com/angelrdgzrivero) ([PR #13](https://github.com/walterfr/UltraStarKaraokeMaker/pull/13)).

## [0.18.5] — 2026-08-05

### Corrigido

- **GPU antiga detectada mas incompatível travava o pipeline em vez de cair pra CPU.** `resolve_device` só conferia se havia uma GPU NVIDIA com driver (`torch.cuda.is_available()`), não se o torch instalado tinha KERNEL compilado pra ela. Placas antigas (ex.: GTX 750 Ti, arquitetura Maxwell) passavam nessa checagem e só quebravam depois, dentro do Demucs, com "CUDA error: no kernel image is available for execution on the device" - sem fallback, sem aviso claro. Agora a capacidade real da GPU é comparada contra os kernels disponíveis no torch antes de escolher CUDA; se não bater, cai pra CPU (mais lento, mas funciona) com aviso no log. Relato de usuário (Vitor).

## [0.18.4] — 2026-08-04

### Corrigido

- **Download do YouTube podia pegar o áudio/vídeo de OUTRA música, em silêncio.** `download_from_youtube` escolhia "o `.wav` mais recente por data de modificação" na pasta de trabalho — se essa pasta já tivesse qualquer outro `.wav` (de um teste anterior, por exemplo), a heurística podia devolver o arquivo errado, sem erro nenhum. Resultado real (relato de usuário): letra de uma música alinhada contra o áudio de outra completamente diferente, alinhamento naufragando (0 âncora exata, 61% interpolado). Mesmo padrão corrigido no download de vídeo. Agora o nome do arquivo baixado é fixo (`audio.wav`/`video.*`), sem ambiguidade possível.

## [0.18.3] — 2026-07-31

### Corrigido

- **Setup do ambiente de IA falhava pra todo mundo desde a v0.18.0.** `requirements.txt` pedia `korean-romanizer>=1.4` — versão que nunca existiu (o pacote real nem chegou a 1.0; a mais recente é 0.28.0). Corrigido o pin. Relato de usuário (Sethid777).

## [0.18.2] — 2026-07-31

### Corrigido

- **Setup não testava a extração de pitch (`swift_f0`), só descobria a quebra na hora de gerar.** `swift_f0` importa `onnxruntime` igual o resgate de voz principal (audio-separator), mas sem proteção de try/except — se o onnxruntime dele falhar (causa comum: falta o Microsoft Visual C++ Redistributable), o sidecar inteiro morre no import, sem gerar nada. O setup validava outras bibliotecas essenciais mas não essa, então dizia "tudo certo" e o usuário só descobria o problema no meio de uma geração real (caso relatado por usuário). Agora `swift_f0` também é validado no setup, com a mesma dica de instalar o VC++ Redistributable se falhar.

## [0.18.1] — 2026-07-31

### Corrigido

- **Log de diagnóstico do sidecar podia sumir em silêncio.** O log de sessão do servidor Python era gravado dentro da pasta de instalação do app — no instalador padrão (`perMachine`, Program Files), essa pasta é só-leitura pra usuário comum, então a gravação falhava e o erro era engolido, virando `/dev/null`. Se o sidecar morresse antes de abrir o log do próprio job (ex.: crash no import do torch/CUDA, caso real com GPU antiga), não sobrava log nenhum, nem pro usuário nem pra nós. Agora esse log fica em `%LOCALAPPDATA%\USKMaker\`, sempre gravável.

## [0.18.0] — 2026-07-31

### Adicionado

- **Romanização estendida para chinês, coreano, russo, ucraniano, hindi e grego.** A opção "Romanizar" (antes só japonês/Hepburn) agora cobre mais idiomas, cada um no sistema padrão: chinês → Pinyin com tom, coreano → Revised Romanization, russo/ucraniano → transliteração cirílico→latino, hindi → IAST, grego → transliteração simples. O checkbox só aparece para idiomas com conversor disponível. Pedido de usuário.

## [0.17.0] — 2026-07-30

### Adicionado

- **Aviso visual para saltos de pitch isolados na revisão.** Em produções com camadas (ex.: harmonia de apoio uma quinta acima do vocal principal), a IA de reconhecimento de pitch às vezes trava numa nota isolada na voz errada — com alta confiança, sem se denunciar. Sem jeito barato de corrigir isso automaticamente sem processar toda música de novo, a tela de Revisão agora sinaliza essas notas (mesmo destaque visual e botão "pular pra próxima" que já existiam para outras notas suspeitas), para correção manual rápida.

## [0.16.0] — 2026-07-30

### Adicionado

- **Colar letra sincronizada (.lrc) manualmente.** A busca automática (LRCLIB) não encontra tudo — gêneros pouco indexados (ex.: EBM, industrial, darkwave) costumam ficar sem resultado. Agora dá para colar o conteúdo de um arquivo `.lrc` encontrado manualmente no site; o app extrai a letra e usa os tempos das linhas como âncoras do alinhamento, do mesmo jeito que a busca automática. Pedido de usuário.
- **Novo resgate automático: detecção de voz (VAD) mais sensível.** Quando o alinhamento sai ruim, o app agora também tenta destravar o reconhecimento de vocais baixos/atmosféricos (comum em trilhas sonoras e certos estilos eletrônicos) que a detecção de voz padrão simplesmente não percebe como canto. Só entra em ação quando o resultado já está ruim, e só fica se realmente melhorar — medido em 51 músicas de terceiros da biblioteca de teste para garantir que não piora quem já funciona bem. Relato de usuário (issue #9).

## [0.15.0] — 2026-07-30

### Corrigido

- **Letra sincronizada (LRCLIB) de gravação errada agora é detectada e ignorada.** O app busca a letra sincronizada só por artista/título, sem confirmar duração — o LRCLIB é uma base colaborativa e pode devolver a versão ao vivo, remix ou edição estendida de outra pessoa. Medido na biblioteca de teste: 66% das letras sincronizadas encontradas tinham duração incompatível com o áudio baixado. Agora, antes de usar, o app confere se a duração bate; se não bater, ignora a letra sincronizada (o alinhamento segue normal só com a IA) em vez de arriscar notas erradas.
- **Log confuso de "idioma não especificado" removido.** Em alguns casos o log mostrava um aviso de que nenhum idioma tinha sido definido, mesmo quando o usuário escolhia um na tela — o idioma escolhido sempre foi usado corretamente na transcrição, era só o aviso que estava errado. Relato de usuário (issue #9).

## [0.14.0] — 2026-07-30

### Adicionado

- **Seleção múltipla de notas na revisão.** `Shift+clique` alterna uma nota dentro/fora do grupo selecionado; `Shift+arraste` no fundo do piano roll abre um retângulo de seleção que soma as notas dentro dele ao grupo. Arrastar qualquer nota do grupo move o **bloco inteiro** (mesmo deslocamento de tempo e pitch em todas), com um único undo para o gesto. `Del` com um grupo selecionado exclui todas de uma vez. Resolve o caso de um trecho inteiro da música sair deslocado do alinhamento automático e precisar ser corrigido de uma vez, sem ajustar nota por nota. Pedido de usuário (issue #11).

## [0.13.0] — 2026-07-29

### Corrigido

- **Aviso de baixa confiança no alinhamento agora é bem mais visível.** Quando o app reconhece pouco da letra na música (ex.: vocais muito processados/eletrônicos), o pacote ainda sai, mas com risco real de estar fora de sincronia — e o aviso disso era um texto pequeno, fácil de não notar na tela de "sucesso". Agora é um banner de destaque (fundo e borda), no mesmo estilo do resto do app. Achado a partir de um relato real de usuário (vocal de música eletrônica processado, reconhecimento de apenas 18% da letra).

## [0.12.0] — 2026-07-26

### Adicionado

- **Romanizar (romaji).** Nova opção nas **Opções**, para músicas em japonês: reescreve a letra do pacote em **romaji** (alfabeto latino, sistema Hepburn), para quem não lê kana/kanji conseguir cantar. O alinhamento continua rodando sobre o japonês original — só o texto final vira romaji. Em letras que já são latinas, não muda nada.

### Corrigido

- **A instalação do ambiente de IA não trava mais por causa do resgate de voz opcional.** Antes, se o `audio-separator` (2º passe de separação, que melhora a voz em algumas músicas) não importasse — situação comum quando falta o Microsoft Visual C++ Redistributable na máquina —, o setup reprovava o ambiente **inteiro** e o app não abria, mesmo com tudo que importa funcionando. Agora esse componente é tratado como **opcional**: o setup só avisa, e o app funciona normalmente (o pipeline usa a separação do Demucs). Para reativar o resgate, basta instalar o VC++ Redistributable e rodar o setup de novo.
- **O indicador de GPU agora diz a verdade.** Antes, o app mostrava "✓ GPU" sempre que havia uma placa NVIDIA no computador — mesmo quando o PyTorch tinha caído para CPU e a geração ia rodar lenta. Agora ele checa se o PyTorch realmente enxerga a CUDA e, quando não, mostra um aviso claro ("⚠ GPU … — torch sem CUDA, rodando em CPU") em vez de um falso positivo.

## [0.11.0] — 2026-07-25

### Adicionado

- **Exportar para o YARG.** Nova opção nas **Opções**: além do pacote UltraStar, o app monta uma subpasta **"(YARG)"** pronta para o [YARG](https://yarg.in). O YARG lê o formato UltraStar `.txt` nativamente — então não há conversão de formato, só empacotamento no layout que ele espera: `notes.txt` (o mesmo chart), `song.ini` (metadados), e os áudios `song.ogg` (instrumental) e `vocals.ogg` (voz isolada), gerados a partir da separação que o app já faz. Capa (`album.jpg`) e vídeo entram quando existem. Respeita a transposição escolhida. Reaproveita tudo que o pipeline já produz, sem custo de processamento extra relevante.

## [0.10.0] — 2026-07-24

### Adicionado

- **Mudança de tom (transposição).** Novo campo **Transpor (semitons)** ao lado do BPM, de −6 a +6. O pacote sai num tom diferente do original: o app desloca o **áudio** (preservando o andamento) **e as notas** juntos, o mesmo número de semitons — tudo fica sincronizado no tom novo. Serve para compartilhar ou tocar fora do jogo já no tom certo, ou em players sem transposição ao vivo. Passos grandes (mais de ±4) degradam o áudio; combinado com o Backtrack, o resíduo da separação aparece mais. O tom é por-música: volta ao original a cada nova geração.

## [0.9.0] — 2026-07-23

### Adicionado

- **Modo backtrack (só instrumental).** Nas opções, marque **Backtrack** e o áudio do pacote sai **sem a voz-guia** — só o instrumental, para cantar por cima (karaokê de verdade). Usa a separação de voz que o app já faz na geração, então não custa tempo a mais. A qualidade é a da separação: pode sobrar um resíduo de voz aqui e ali. O alinhamento e as notas não mudam — só o áudio empacotado.

## [0.8.0] — 2026-07-23

### Adicionado

- **Botão "Gerar de novo".** Na tela de resultado, gera a mesma música outra vez sem redigitar nada. Útil quando a separação da voz sai ruim numa tentativa — ela varia a cada geração, e a próxima costuma melhorar.
- **A tela de resultado agora explica quando usar "Revisar".** Muita gente não percebia que a Revisão conserta um trecho quebrado **sem gerar de novo** — então mexer na letra e regerar acabava estragando partes que já estavam boas. Agora há uma dica no botão deixando claro: para acertar pedaços específicos, use Revisar (ajusta as notas sem re-separar a voz); regenerar é para quando a separação inteira saiu ruim.

## [0.7.1] — 2026-07-22

### Corrigido

- **O download de capa/fundo/vídeo na revisão sempre falhava** com "o download dos complementos falhou". A parte que baixa os arquivos misturava mensagens de aviso na resposta que o app lê, e isso a corrompia — não tinha a ver com o seu ambiente de IA. Corrigido; o download funciona.

## [0.7.0] — 2026-07-22

### Adicionado

- **Aviso na tela quando uma música (ou a fila) termina.** Se você deixou o USKMaker gerando e foi fazer outra coisa, o Windows te avisa quando fica pronto — `✓ Pronto: Artista - Título`, ou um resumo da fila. Só aparece quando a janela do app **não** está em foco (se você está olhando a tela, não incomoda).
- **A revisão sugere baixar capa, fundo e vídeo que faltam.** Ao escolher um pacote para revisar, o app analisa a pasta e mostra o que está faltando — com um botão para **baixar de uma vez** o que não tem (capa via MusicBrainz, fundo via fanart.tv, clipe via YouTube). Funciona também com **pacotes que não foram gerados aqui**: nesse caso o app lê o `.txt` para saber artista/título e o que já existe. *(Editar as notas continua só para pacotes gerados pelo USKMaker.)*

## [0.6.0] — 2026-07-20

### Adicionado

- **41 idiomas de música, não mais só 3.** O seletor "Idioma da música" trazia apenas português, inglês e espanhol — quem tinha música em croata, coreano, alemão, japonês etc. ficava sem opção (forçar o inglês dava resultado ruim). Agora o seletor lista os 41 idiomas que o app consegue alinhar palavra a palavra. Para idiomas de escrita não-latina (coreano, japonês, russo, árabe…), escreva a letra na escrita nativa (한국어, não romanizado) — um aviso aparece ao escolher esses. *(O motor já suportava todos; faltava a opção na tela.)*

## [0.5.1] — 2026-07-19

### Corrigido

- **Algumas músicas falhavam ao gerar com o erro `cannot access local variable 'pct'`.** Acontecia justamente com as músicas que o app alinhou **perfeitamente** (nenhuma palavra estimada) — gravações limpas. Um erro de programação fazia o app quebrar logo depois do alinhamento, ao montar os avisos de qualidade. Corrigido; essas músicas geram normalmente agora. (Bug presente desde a v0.3.8.)

## [0.5.0] — 2026-07-18

### Corrigido

- **Quando o "Configurar ambiente de IA" falhava, ele escondia o motivo.** A tela mostrava só `Traceback (most recent call last):` e parava ali — sem dizer qual biblioteca falhou nem qual foi o erro, deixando "rode de novo" como única saída. A causa era do próprio script: no PowerShell do Windows, a primeira linha de erro do Python virava uma falha fatal e o resto do diagnóstico era descartado. Agora cada biblioteca é testada em separado e, quando alguma falha, o setup diz **qual** e mostra o **fim do traceback** (onde está o erro de verdade). De quebra, um simples aviso (como o do "torchcodec") não reprova mais uma biblioteca que carregou bem.

### Alterado

- **Nova interface: a janela virou um workspace de duas colunas e não rola mais.** À esquerda ficam a música e a letra (que agora ocupa toda a altura disponível); à direita, o pacote (idioma, BPM, pasta e opções) em cartões. O botão **Gerar** fica sempre visível numa barra fixa embaixo — antes era preciso rolar a página inteira para alcançá-lo. Durante a geração, a coluna da direita mostra só o progresso; ao terminar, só o resultado. Em janelas estreitas as colunas se empilham sozinhas. As opções ganharam rótulos curtos com a explicação no tooltip, para caberem numa linha.

## [0.4.1] — 2026-07-17

### Corrigido

- **Um link do YouTube baixava a playlist inteira.** Quando o link vinha com `&list=...` (o "Mix"/rádio automático que o YouTube adiciona sozinho, ou uma playlist), o app baixava a lista inteira — você colava um clipe e recebia uma dúzia de músicas. Agora baixa só o vídeo que você escolheu.
- **Trava no alinhamento (Etapa 4) para quem não tem o ffmpeg no PATH do sistema.** A geração ia até a Etapa 4 e morria com um erro enorme (`WinError 2`, "o sistema não consegue encontrar o arquivo"). Causa: a biblioteca de alinhamento chamava o `ffmpeg` pelo nome, sem usar o ffmpeg que o app já traz embutido. Agora o ffmpeg embutido entra no caminho do processo antes do alinhamento — não é mais preciso ter ffmpeg instalado à parte. (O aviso barulhento sobre "torchcodec" que aparecia junto era inofensivo, não era a causa.)

## [0.4.0] — 2026-07-17

### Adicionado

- **Modo dueto (duas vozes).** Marque a caixa **Dueto** e diga na letra quem canta cada trecho com uma tag no início da linha — `P1:`, `P2:` ou `P1&P2:` quando cantam juntos (linha sem tag continua com o cantor da anterior). O pacote sai no formato de dueto que a comunidade usa: headers `#P1`/`#P2` (os nomes vêm do artista, ex.: "Elton John & Kiki Dee"), o corpo em dois blocos `P1`/`P2` e o sufixo `[DUET]` no arquivo. As duas vozes já estão no vocal que o app isola — o alinhamento não muda, a tag só diz de quem é cada linha. Em dueto, o resgate por voz principal isolada é pulado (ele descartaria o segundo cantor).

## [0.3.8] — 2026-07-17

### Adicionado

- **Aviso quando o app não reconhece bem a letra na música.** Havia um jeito de o pacote sair fora de sincronia sem nenhum aviso: quando o app "ouvia" outra coisa e encaixava as notas com falsa confiança, nos lugares errados. O aviso anterior só pegava o caso em que o app *não conseguia* encaixar — não o caso em que ele encaixava errado. Agora, quando o reconhecimento da letra fica baixo, a tela de resultado avisa para você conferir a sincronia (e, se estiver ruim, gerar de novo). Descoberto medindo 60 músicas contra charts feitos à mão.

## [0.3.7] — 2026-07-17

Duas melhorias na precisão das notas, as duas medidas contra 1444 charts feitos à mão.

### Alterado

- **Menos til (`~`) sobrando.** O `~` marca uma nota que sustenta e muda de altura dentro da mesma sílaba — mas o app estava exagerando: colocava `~` em três vezes mais notas que os charts feitos à mão. A causa era confundir uma nota que *escorrega* de altura (algo comum ao cantar) com uma mudança de nota de verdade. Agora a proporção de `~` está alinhada com o que os humanos fazem.

### Corrigido

- **Número na letra podia levar uma nota para o lugar errado.** Quando o app "ouvia" um número na música (ex.: "17") e a sua letra também trazia o número escrito como dígito, ele podia fixar uma nota num tempo inventado, com falsa confiança. Agora esse caso é detectado e a nota é medida do jeito certo. (Escrever o número por extenso na letra — "dezessete" — nunca foi afetado.)

## [0.3.6] — 2026-07-17

### Corrigido

- **Quem instalou nas últimas semanas provavelmente está rodando sem a GPU — e nem sabe.** A instalação baixava ~2,5 GB da versão do PyTorch com CUDA e, no passo seguinte, **trocava tudo por uma versão sem CUDA** sem avisar. O resultado: processamento na CPU (~10 min por música em vez de ~2), com o app ainda mostrando "✓ GPU". Pior: quando dava para perceber, a mensagem culpava o **driver de vídeo** — que nunca teve nada a ver. **Se você tem GPU NVIDIA, rode o Configurar ambiente de IA de novo** e confira a linha final: deve dizer `CUDA disponivel: True`.
  *(O bug apareceu sozinho, sem ninguém mexer em nada: a biblioteca que fazíamos o download passou a servir uma versão mais nova do que a que o app precisa.)*

- **Músicas que saíam completamente fora de sincronia agora se resolvem sozinhas.** A separação da voz varia a cada tentativa, e de vez em quando sai uma ruim — quando isso acontece, o app não reconhece o canto e o pacote inteiro sai errado. Agora ele detecta e **refaz a separação automaticamente**, ficando com o melhor resultado. Custa 1–3 minutos, e só nos casos em que a primeira tentativa falhou.

- **Se mesmo assim falhar, o app avisa** em vez de entregar calado. Antes, um pacote com 89% das notas estimadas trazia o mesmo aviso discreto de um com 5%.

- **Notas depois do fim da música.** Quando o alinhamento se perdia, as notas podiam ser escritas além do fim do áudio — o jogo mostrava nota sem ter o que cantar.

### Alterado

- **`#GAP` arredondado para 10 ms** (`1927` → `1930`). O valor vinha do início da primeira palavra detectada, cuja precisão real é de dezenas de milissegundos — o milissegundo ali era ruído com cara de exatidão. É a convenção da comunidade, e 10 ms está bem abaixo do que o ouvido percebe.

## [0.3.5] — 2026-07-16

### Adicionado

- **Faixas separadas de voz e instrumental no pacote** (opcional). Marcando a caixa, o pacote leva também a voz isolada e o playback, e o jogo passa a poder **controlar o volume da voz-guia separado do instrumental** — subir para aprender a música, zerar para cantar sozinho. A separação já acontecia de qualquer jeito (é como o app entende o canto); antes as faixas eram descartadas no fim. O pacote fica quase 3× maior, por isso a caixa vem desmarcada.

### Corrigido

- **O BPM manual voltou a ser literal.** Na v0.3.4 o valor digitado era ajustado junto com o automático. O campo existe para você mandar quando a detecção erra — então agora vai exatamente o que você digitou. Se o valor ficar fora da faixa que dá as notas mais precisas, o log só avisa, sem mexer no número.

## [0.3.4] — 2026-07-16

Melhorias de qualidade do chart e um bug que quebrava pacotes em silêncio. Boa parte veio de revisar os projetos vizinhos ([UltraSinger](https://github.com/rakuri255/UltraSinger), [UltraStar-Creator](https://github.com/UltraStar-Deluxe/UltraStar-Creator), [usdb_syncer](https://github.com/bohning/usdb_syncer) e a [spec oficial](https://github.com/UltraStar-Deluxe/format)).

### Corrigido

- **Título com `?`, `/` ou `:` quebrava o pacote.** Sanitizávamos o nome da pasta, mas não o dos arquivos dentro dela — e bastava um caractere comum para dar errado de três jeitos: "AC/DC" fazia o áudio ir parar em outra pasta (pacote sem som, sem erro nenhum), "Quem?" fazia a geração falhar, e "Song 2: Live" criava um arquivo de **0 byte** com o áudio escondido num *stream* do NTFS — sem reclamar. Agora os nomes seguem a mesma convenção que o USDB usa ("AC/DC" vira "AC-DC"). O título e o artista continuam intactos dentro do arquivo e nas buscas de capa/ano/gênero.
- **Notas muito mais precisas: o `#BPM` agora usa a grade fina dos charts feitos à mão.** O `#BPM` do UltraStar não é o andamento da música — é a unidade da grade de tempo. Gravávamos o andamento real, o que dava uma grade grossa demais: **59% das notas ficavam presas na duração mínima**, porque a duração real delas simplesmente não cabia. Agora a duração das notas reflete o que é cantado de verdade, e o erro de tempo por nota caiu pela metade.
- **Números na letra ("20", "1985") saíam com a nota errada.** Ninguém canta "dois-zero", canta "vinte" — e o alinhador não entende dígitos. A nota do número saía até 6× curta demais e adiantada. Agora ela acompanha o que é cantado. A letra continua escrita do seu jeito, com o número.

### Adicionado

- **Tag `#AUDIO`** no pacote, junto do `#MP3` e apontando para o mesmo arquivo. É para onde o formato está migrando: a spec já manda os players preferirem o `#AUDIO` quando ele existe, e a próxima versão do formato o torna obrigatório. Escrever os dois atende player novo e antigo.

### Nota

- O ambiente de IA ganhou uma biblioteca nova (para os números por extenso). Se você **não** rodar o **Configurar ambiente de IA** de novo, tudo continua funcionando — só a correção dos números não entra em ação.

## [0.3.3] — 2026-07-16

### Alterado

- **O Git não é mais necessário para instalar.** O `whisperx` (a biblioteca de alinhamento) era a única dependência instalada direto do repositório do GitHub (`git+https://...`), e só por causa dela o **Configurar ambiente de IA** exigia Git na máquina. Quem não tinha via o setup morrer no meio e a geração falhar depois com *"o sidecar encerrou inesperadamente"*, sem nem gerar log. Agora ele vem do PyPI, com a versão fixa (`whisperx==3.8.7rc1`) — o que também torna a instalação reproduzível, já que o `git+` seguia o último commit do repositório, um alvo móvel. É exatamente a mesma versão de antes: o pacote do PyPI foi verificado como o mesmo código, arquivo por arquivo, e confirmado com uma geração completa. Pacotes gerados não mudam.

## [0.3.2] — 2026-07-16

### Corrigido

- **O app dizia "ambiente OK" quando não estava.** Se a configuração do ambiente de IA falhasse no meio, o app mostrava o ✓ verde mesmo assim e escondia o botão de configurar; a geração então falhava com *"o sidecar encerrou inesperadamente"* e **sem gerar log** (o processo morria antes de criá-lo). Agora o app confere as bibliotecas de verdade e avisa quais faltam.
- **O setup falha de verdade quando dá errado**, em vez de terminar com mensagem de sucesso.

### Adicionado

- **Notas douradas automáticas** (`*`) nas partes sustentadas, como nos charts feitos à mão (~5% das notas, proporção calibrada medindo charts da comunidade). Antes os pacotes saíam sem nenhuma.
- **Consistência de oitava** no pitch — corrige notas isoladas em que o detector errava a oitava.

### Alterado

- **Timing bem mais preciso** — a divisão das sílabas segue a voz de verdade (em vez de dividir o tempo em partes iguais), com **melisma (`~`) real** nas sílabas sustentadas e âncoras de alinhamento mais robustas. Contribuição de [@Alejololer](https://github.com/Alejololer).
- **Resgate de voz principal** — quando o coro atrapalha o alinhamento, o app isola a voz principal e tenta de novo, só aceitando se melhorar. Contribuição de [@Alejololer](https://github.com/Alejololer).
- A tela de revisão passa a sinalizar também as notas medidas com **baixa confiança**, não só as estimadas.
- Novo módulo `eval/`: harness de avaliação de qualidade (pontuação no domínio do tempo). Contribuição de [@Alejololer](https://github.com/Alejololer).

## [0.3.1] — 2026-07-15

### Corrigido

- **O setup não abria em algumas máquinas** — o botão "Configurar ambiente de IA" falhava com um erro de caminho (`Join-Path ... o valor do argumento "drive" é nulo`) no Windows PowerShell 5.1.
- **Crash com acentos/emoji** — títulos ou tags com caracteres especiais (CJK, emoji) derrubavam o processamento no Windows. Tudo em UTF-8 agora.

### Adicionado

- **Preenchimento automático de título e artista** a partir das tags do arquivo de áudio (só os campos ainda vazios).
- **Imagem de fundo `#BACKGROUND`** no pacote: fundo 16:9 real via [fanart.tv](https://fanart.tv/get-an-api-key/) (opcional, com `FANARTTV_API_KEY`); sem a chave, reaproveita a capa — assim todo pacote com capa passa a ter fundo.
- **Correção automática de BPM** — conserta o erro comum de "meio/dobro" no andamento detectado.
- **Caixa "deixar só o essencial"** — ao fim da fila, apaga os auxiliares (`.lrc`/`.log`/`.json`) de cada pasta (opcional; remove a tela de revisão daquele pacote).
- Link discreto de apoio ao projeto na página "Sobre".

### Alterado

- Campos de **título/artista movidos para acima da busca de letra** — a busca depende deles.

## [0.3.0] — 2026-07-12

### Adicionado

- **Auto-setup do ambiente de IA por um botão.** "Configurar ambiente de IA" baixa o `uv` (que instala o Python 3.12 se você não tiver), um **ffmpeg embutido** (com libvorbis) e as bibliotecas de IA, com progresso ao vivo no app. Acabou a necessidade de instalar Python à mão, pôr o ffmpeg no PATH ou rodar o `setup-sidecar.ps1` (que segue disponível como alternativa).

## [0.2.2] — 2026-07-12

### Corrigido

- **Máquinas sem GPU NVIDIA** (ex.: Intel Iris Xe) falhavam com `AssertionError: Torch not compiled with CUDA enabled`, mesmo com a interface indicando modo CPU. O app agora detecta a ausência de CUDA e roda tudo na CPU automaticamente.

## [0.2.1] — 2026-07-12

Correções a partir de feedback da comunidade, validadas contra a [spec oficial do formato](https://github.com/UltraStar-Deluxe/format/blob/main/The%20UltraStar%20File%20Format%20(v1).md).

### Corrigido

- **Til (`~`) nas sílabas** — o `~` era prefixado em toda sílaba de continuação, e o jogo exibia o til literal na tela ("Ju~rei").
- **GAP / primeira nota** — a primeira nota agora começa no beat 0 e o atraso real do canto vai para a tag `#GAP`, então re-sincronizar com outro áudio é só ajustar o `#GAP`.
- **Mensagens de erro traduzidas** — os erros vindos do núcleo Rust passam a respeitar o idioma da interface.

## [0.2.0] — 2026-07-12

### Adicionado

- **Fila de músicas + modelos quentes** — um sidecar Python persistente mantém os modelos carregados entre músicas; da 2ª em diante o alinhamento fica bem mais rápido.
- **Buscar letra (LRCLIB)** por artista + título. Havendo versão sincronizada, os tempos de cada linha entram como âncoras no alinhamento.
- **Interface bilíngue PT/EN**, detectando o idioma do sistema.
- **Saída organizada** numa subpasta `Artista - Título` (padrão das coleções UltraStar).
- Splash, página "Sobre" e ícone nítido na barra de tarefas.

### Alterado

- **Reformulação de UX** — checagem de ambiente na abertura, validação da letra em tempo real, lista de etapas com estado e duração, cancelamento de verdade, e resultado com capa, metadados e contagem de notas medidas vs. estimadas.

## [0.1.0] — 2026-07-09

Primeira release pública: pipeline completo (letra sincronizada, pitch, BPM, metadados, vídeo), instalador Windows e setup assistido do ambiente de IA.

[0.9.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.9.0
[0.8.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.8.0
[0.7.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.7.1
[0.7.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.7.0
[0.6.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.6.0
[0.5.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.5.1
[0.5.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.5.0
[0.4.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.4.1
[0.4.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.4.0
[0.3.8]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.8
[0.3.7]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.7
[0.3.6]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.6
[0.3.5]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.5
[0.3.4]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.4
[0.3.3]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.3
[0.3.2]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.2
[0.3.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.1
[0.3.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.3.0
[0.2.2]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.2
[0.2.1]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.1
[0.2.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.2.0
[0.1.0]: https://github.com/walterfr/UltraStarKaraokeMaker/releases/tag/v0.1.0
