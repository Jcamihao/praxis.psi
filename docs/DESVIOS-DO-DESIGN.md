# Desvios do design system Praxis v4

Onde o app NAO segue o brandbook v4 ao pe da letra, e por que. Fonte: `docs/brandbook/praxis-brandbook-v4.dc.html` e `docs/DESIGN-SYSTEM-PRAXIS-V4.md`. Atualizado em 2026-12-22.

## Decisoes do dono (fora do manual)
1. **Menu lateral maior que o manual.** O manual diz 196 px; o app usa 232,8 px, com itens 3% menores (ajustes pedidos pelo dono).
2. **Trocar senha e Seguranca ficam no menu do avatar**, nao no menu lateral. Decisao em aberto: o dono ainda escolhe onde ficam.
3. **Favicon com "p."** (quadrado preto, p branco, ponto azul). O manual propoe "ps." como provisorio para o produto; decisao em aberto.

## Escolhas do agente (nao estao no manual; o dono viu e aprovou nos prints)
4. **Novo paciente e um dialog** (640 px, opcao `wide` do Dialog) aberto sobre a lista. `/pacientes/novo` redireciona para `/pacientes?novo=1`.
5. **Formularios em duas colunas** (nome | nascimento, telefone | e-mail) quando a tela tem mais de 640 px e o formulario mais de 28 rem. Uma coluna no celular.
6. **"Limpar" dentro do campo de data**, como texto sublinhado a direita do icone de calendario (aria-label "Limpar data").
7. **Menu lateral no celular** vira barra preta no topo com botao de menu; o manual so descreve o desktop.

## Contraste (calculado dos tokens, WCAG 2.1)
| Par | Razao | Situacao |
|---|---|---|
| texto #0B0B0C sobre branco | 19,7:1 | ok |
| texto #55555A (cinza 600) sobre branco / fundo #F4F4F2 | 7,4:1 / 6,7:1 | ok |
| texto preto sobre azul #38B6FF | 8,7:1 | ok |
| texto #C9C9CC / #A0A0A5 sobre preto (menu) | 11,9:1 / 7,6:1 | ok |
| **texto #8A8A8F (cinza 500) sobre branco** | **3,4:1** | abaixo de 4,5:1; so deve ser usado em placeholder, nunca em texto que carrega informacao |
| **borda do campo #D6D6D2 sobre branco / fundo** | **1,5:1 / 1,3:1** | abaixo de 3:1 (WCAG 1.4.11). Segue o manual; o foco (anel de 3 px) e o erro (2 px) compensam. Se o dono quiser ganhar contraste, a borda precisa escurecer |

## Pendente de desenho (Claude Design)
- Estados vazios da ficha do paciente (Prontuario e Rascunhos): hoje em texto grande e preto, pesado perto do resto. Ver "Estados obrigatorios" em `docs/PROMPT-TELAS.md`.
- Tela ADMIN "E-mails" (bloco 88 do PROMPT-TELAS).

## NAO verificado
- Foco por teclado, ordem de tabulacao e leitor de tela nas telas migradas (so os specs automaticos).
- Largura de 1024 px; Firefox e Safari.
- No navegador, so foram vistas: login, inicio, pacientes (lista, ficha, novo), equipe, agenda, trocar senha, seguranca e linha do tempo. Leitura de documento, novo documento e telas de IA nao tiveram print.
