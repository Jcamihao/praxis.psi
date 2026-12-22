# Design system Praxis v4 no praxis.psi

Fonte: Manual de marca Praxis v4 (dezembro de 2026), seções 15 (praxis.psi), 19 (Design system) e 20 (Componentes básicos). Arquivo original do dono: `Praxis Brandbook v4.dc.html` (Downloads). **Decisão do dono (2026-12-21): este é o design system PADRÃO do app.** Ele substitui o "intelly" de `docs/DESIGN-SYSTEM.md` (2026-10-31) e a paleta híbrida de 2026-11-13. O front é feito pelo Claude Design (ver `docs/PROMPT-TELAS.md`, bloco 00); o agente de código não mexe no front.

## Diferenças do praxis.psi de hoje para o sistema geral (a seção 15 do manual pede decidir cada uma)
| Item | Sistema geral (alvo) | praxis.psi hoje |
|---|---|---|
| Botão primário | Pílula azul #38B6FF com texto preto em negrito, uma vez por área; alturas 40/46/52/60 | Preto com texto branco; azul só em "em andamento" |
| Raio do cartão | 20 px, sem sombra e sem borda | 12 px |
| Campo | 52 px (54 no celular), raio 12, borda 1,5 px #D6D6D2, rótulo em negrito acima | 40 px, pílula, borda 1,5 px #2A2A2D |
| Navegação | Pílula no topo preto; barra inferior de até 4 abas no celular | Menu lateral preto de 196 px |

Decisão do dono (2026-12-21): alinhar botão, raio do cartão e campo ao sistema geral. **Navegação:** menu lateral de 196 px (seção 15 do manual, estrutura escrita para o praxis.psi). O dono pediu o design system "exatamente como está no brandbook"; a pílula no topo é do sistema geral.

## Regras do praxis.psi que ficam (seção 15)
- Área de trabalho até 96 rem; leitura de documento e telas de IA até 72 rem; ficha do paciente em duas colunas a partir de 60 rem.
- Corpo de 18 px (leitura longa); título Display Black 56 (36 no celular), subtítulo Display Bold 28, título de cartão 18, legenda e tabela 14.
- Pastéis só em status, aviso e avatar, sempre com texto preto; nunca em ação nem em texto.
- Privacidade: fontes e ícones hospedados no próprio app, SEM Google Fonts nem CDN (o manual mostra Lucide por CDN no praxis.rh; o praxis.psi continua com Lucide por npm). Nada de dado do paciente em título de página.
- IA: sempre rascunho; a psicóloga revisa e aprova; a pílula "IA" leva texto para leitor de tela.
- Símbolo reduzido do produto ("p." já é o da marca; "ps." é proposta provisória): ainda a decidir.

## Regras gerais que passam a valer (seções 19 e 20, resumo)
- Proporção 60/30/10: preto e branco carregam; azul só no que pede ação. Azul nunca como texto sobre claro; texto sobre azul é sempre preto.
- Fundos chapados (sem gradiente, textura ou imagem). Cartões brancos sem sombra e sem borda; hover = contorno interno preto 1,5 px; selecionado = 2 px. Sombra só em menu e toast.
- Raios: 6 tag e esqueleto · 12 campo · 16 aviso e menu · 20 cartão · 24 diálogo · 999 botão, chip, filtro e busca.
- Espaço em base de 4 px; alvo de toque mínimo de 44 px; foco com anel de 3 px (preto sobre claro, branco sobre escuro).
- Status nunca só por cor: ponto de 9 px com forma + texto. Erro sem vermelho: borda de 2 px, ícone e mensagem em negrito. Rótulo sempre visível acima do campo.
- Ícones Lucide, traço 2, pontas arredondadas (16 no texto, 18 em botão, 22 em aba). Sem emoji. Movimento 150 a 200 ms; respeitar "reduzir movimento".
- Escrita: "você" e "a gente"; frases curtas terminadas em ponto; botão de ação sem ponto; só a primeira letra maiúscula; erro diz o que fazer sem repetir o valor digitado; vazio convida à ação; carregando em gerúndio ("Salvando…"); ação indisponível = linha com cadeado dizendo o motivo.
- Componentes básicos (todos com forma e comportamento fixos): botões, campos, etiquetas de status por forma, etiquetas/avisos/avatares em pastel, avisos e toast (pílula preta, some em 2,4 s), estado vazio e de erro, diálogo (raio 24, destrutivo em duas etapas) e menu do avatar, navegação e listas.
- Assinatura eletrônica (quando chegar o item 86): o manual já fixa o texto "Assinatura eletrônica simples, feita pelo próprio usuário (Lei 14.063/2020)." e proíbe as palavras "certificado" e "assinatura qualificada" na tela. Isso ainda precisa do plano explicado ao dono.

## Tokens (copiados do manual v4, bloco .ds-scope)
```css
:root {
  --praxis-black:#0B0B0C;
  --praxis-white:#FFFFFF;
  --praxis-sky:#38B6FF;
  --praxis-gray-light:#F4F4F2;
  --praxis-gray:#55555A;
  --gray-50:#FAFAF8;
  --gray-100:#F4F4F2;
  --gray-150:#EDEDEA;
  --gray-200:#DEDEDA;
  --gray-250:#D6D6D2;
  --gray-300:#C9C9C5;
  --gray-400:#B4B4B8;
  --gray-500:#8A8A8F;
  --gray-600:#55555A;
  --ink-950:#0B0B0C;
  --ink-900:#1A1A1C;
  --ink-800:#2A2A2D;
  --ink-700:#3A3A3E;
  --ink-500:#6E6E73;
  --ink-text-3:#A0A0A5;
  --ink-text-2:#C9C9CC;
  --pastel-pink:#F7CDEA;
  --pastel-yellow:#F4D56A;
  --pastel-blue:#C3D2F0;
  --pastel-periwinkle:#A9BFEA;
  --pastel-sand:#EDD47A;
  --pastel-olive:#AEBB7F;
  --bg-page:var(--gray-100);
  --bg-inverse:var(--praxis-black);
  --surface-card:var(--praxis-white);
  --surface-sunken:var(--gray-150);
  --surface-row-hover:var(--gray-50);
  --surface-inverse-raised:var(--ink-900);
  --text-1:var(--praxis-black);
  --text-2:var(--gray-600);
  --text-placeholder:var(--gray-500);
  --text-on-inverse:var(--praxis-white);
  --text-on-inverse-2:var(--ink-text-2);
  --text-on-inverse-3:var(--ink-text-3);
  --text-on-inverse-mute:var(--ink-500);
  --text-on-accent:var(--praxis-black);
  --accent:var(--praxis-sky);
  --dot:var(--praxis-sky);
  --border-divider:var(--gray-200);
  --border-row:var(--gray-150);
  --border-input:var(--gray-250);
  --border-control:var(--gray-300);
  --border-strong:var(--praxis-black);
  --border-inverse:var(--ink-800);
  --border-inverse-control:var(--ink-700);
  --focus-ring:var(--praxis-black);
  --focus-ring-inverse:var(--praxis-white);
  --status-filled:var(--praxis-black);
  --status-accent:var(--praxis-sky);
  --status-muted:var(--gray-400);
  --status-outline:var(--gray-600);
  --tag-ok:var(--pastel-blue);
  --tag-pending:var(--pastel-yellow);
  --tag-alert:var(--pastel-pink);
  --notice-error:var(--pastel-pink);
  --notice-ok:var(--pastel-blue);
  --folha-aberta:var(--pastel-yellow);
  --folha-consolidada:var(--pastel-blue);
  --folha-calculada:var(--pastel-olive);
  --folha-fechada:var(--pastel-periwinkle);
  --avatar-1:var(--pastel-sand);
  --avatar-2:var(--pastel-olive);
  --avatar-3:var(--pastel-periwinkle);
  --avatar-4:var(--pastel-yellow);
  --avatar-5:var(--pastel-pink);
  --scrim:rgba(11, 11, 12, 0.5);
  --space-1:4px;
  --space-2:8px;
  --space-3:12px;
  --space-4:16px;
  --space-5:20px;
  --space-6:24px;
  --space-7:28px;
  --space-8:32px;
  --space-10:40px;
  --space-12:48px;
  --space-14:56px;
  --container-max:1360px;
  --container-pad:32px;
  --section-label-width:220px;
  --section-gap-x:48px;
  --radius-xs:6px;
  --radius-input:12px;
  --radius-notice:16px;
  --radius-card:20px;
  --radius-modal:24px;
  --radius-device:56px;
  --radius-pill:999px;
  --shadow-hover-outline:inset 0 0 0 1.5px #0B0B0C;
  --shadow-selected-outline:inset 0 0 0 2px #0B0B0C;
  --shadow-toast:0 8px 24px rgba(0, 0, 0, 0.18);
  --shadow-menu:0 16px 40px rgba(0, 0, 0, 0.22);
  --shadow-floating:0 0 0 1px #E2E2DE, 0 8px 24px rgba(0, 0, 0, 0.08);
  --control-sm:40px;
  --control-md:46px;
  --control-lg:52px;
  --control-xl:60px;
  --touch-min:44px;
  --avatar-sm:34px;
  --avatar-md:40px;
  --avatar-lg:48px;
  --dot-status:9px;
  --duration-fast:150ms;
  --duration-base:200ms;
  --type-hero-size:clamp(44px, 5.6vw, 76px);
  --type-hero-sentence-size:clamp(30px, 3.8vw, 52px);
  --type-section-size:36px;
  --type-stat-size:40px;
  --type-stat-lg-size:48px;
  --type-row-title-size:24px;
  --type-card-title-size:20px;
  --type-ui-lg:17px;
  --type-ui:15px;
  --type-ui-sm:14px;
  --type-label:13px;
  --type-micro:12px;
  --font-display:"Red Hat Display", system-ui, sans-serif;
  --font-text:"Red Hat Text", system-ui, sans-serif;font-family:var(--font-text);color:var(--text-1)
}
```

Lista completa de 71 cores e componentes: ver o arquivo original do manual (seções 19 e 20).
