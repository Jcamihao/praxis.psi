# Plano: design system Praxis v4 no front do praxis.psi

Decisão do dono (2026-12-21): o agente faz TODO o design system e os componentes do praxis.psi, **exatamente como está no brandbook**. Esta é exceção à regra "agente não faz front" (vale só para o design system; features novas seguem pelo `docs/PROMPT-TELAS.md`).

## Fonte de verdade (ordem de precedência)
1. `docs/brandbook/praxis-brandbook-v4.dc.html` seção 20 (Componentes básicos): markup e estilos inline exatos de cada componente. Seção 19: tokens, raios, espaço, regras. Seção 15: estrutura do praxis.psi (menu lateral 196 px, corpo 18 px, container 96 rem / leitura 72 rem).
2. `docs/DESIGN-SYSTEM-PRAXIS-V4.md` (resumo, tokens).
Texto do manual não pode ser lido pelo `ng`: o arquivo precisa de `support.js` e CDN para renderizar. Para extrair markup: `grep`/`sed` no HTML. Para ver renderizado: o dono abre o arquivo no navegador.

## Decisões fixas
- Botão primário = pílula azul #38B6FF, texto preto negrito, uma vez por área; alturas 40/46/52/60. Cartão: raio 20, sem sombra, sem borda. Campo: 52 px (54 no celular), raio 12, borda 1,5 px, rótulo em negrito acima. Erro sem vermelho (borda 2 px preto + ícone + mensagem em negrito). Status por forma de ponto 9 px + texto.
- **Navegação:** o manual traz duas coisas (seção 15 descreve menu lateral de 196 px para o praxis.psi; seção 19/20 mostra pílula no topo como sistema geral). Seguimos a **seção 15 (menu lateral)**, que é a estrutura escrita para este produto. Se o dono quiser a pílula no topo, é uma troca só no shell.
- Ícones Lucide por npm e fontes @fontsource (sem CDN). Falta incluir Red Hat Display 500 (o manual usa 500/700/900).
- Tokens novos com os nomes do manual (--praxis-*, --gray-*, --ink-*, --pastel-*, --radius-*, --space-*). Aliases dos nomes antigos (`--cream-*`, `--ink-*` antigos, `--radius-card`...) ficam temporariamente em um bloco "legado" para não quebrar tela ainda não migrada; o bloco é removido na fase 6.

## Fases (um subagente por vez; cada fase termina com lint, format, build e testes dos arquivos tocados; conferência do agente principal)
- **F1 Fundação:** `tokens.scss` novo + bloco legado, `styles.scss` base (reset, foco 3 px, tipografia, reduzir movimento), fonte Display 500, componentes base em `app/ui`: Button (variantes e alturas), Field (texto, erro, somente leitura, lista, busca, interruptor, caixa), StatusDot, Tag pastel, Notice, Toast, EmptyState, Dialog, Avatar, Card, Logo/lockup praxis.psi, Icon. Specs.
- **F2 Moldura e acesso:** shell (menu lateral 196 px, item ativo azul com barra de 2 px, abaixo de 832 px barra no topo), login, cadastro, trocar senha, acesso.
- **F3 Início e pacientes:** início, lista de pacientes, ficha, linha do tempo.
- **F4 Documentos e IA:** documento novo, leitura, geração por IA e acompanhamento.
- **F5 Equipe, agenda, termo, segurança.**
- **F6 Fechamento:** remover bloco legado, `docs/DESIGN-SYSTEM.md` arquivado, conferência visual no navegador (1440 e 390 px), contraste, a11y, lista de desvios do manual em `docs/DESVIOS-DO-DESIGN.md`.

## Regras do fluxo
Subagente de pixel = Sonnet (medium); revisão = Sonnet; nunca Opus. Máquina leve: `nice -n 19 ionice -c3 taskset -c 0,1`, `NODE_OPTIONS=--max-old-space-size=1024`, build, lint e teste nunca juntos, testes só dos arquivos tocados e em um fuso. Sem CDN, sem innerHTML, sem dado do paciente em título de página.
