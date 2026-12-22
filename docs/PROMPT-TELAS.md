# Prompt de telas (para o Claude Design)

Arquivo vivo. O agente de código faz só o BACK do praxis.psi. Toda mudança que precisar de tela nova, página, rota de front, botão ou alteração visual entra aqui, com o que o back já entrega. O dono copia o bloco da feature e manda ao Claude Design. Atualizar a cada task com efeito no front.

## Contexto fixo (vale para toda tela)
- Front: Angular 20, componentes standalone, Signals, zoneless. Pasta `frontend/`.
- Visual: `docs/DESIGN-SYSTEM-PRAXIS-V4.md` e `frontend/src/styles/tokens.scss` (Manual de marca Praxis v4; desvios em `docs/DESVIOS-DO-DESIGN.md`). Botão primário azul `#38B6FF` com texto preto, menu lateral preto `#0B0B0C`. Texto sobre o azul é SEMPRE preto (branco reprova contraste). Fonte Red Hat Display e Red Hat Text auto-hospedadas. Ícones Lucide por npm. Nada de CDN.
- Sigilo: nunca pôr texto clínico em URL, storage do navegador, console ou log. Nada de `innerHTML`. Sessão em cookie httpOnly com CSRF.
- Telas do app (psicólogo) usam a skill `impeccable`. Telas públicas do paciente: simples, celular primeiro, sem login, sem dado do psicólogo exposto.
- Estados obrigatórios em toda tela: carregando, vazio, erro (inclui 503 "muita demanda"), sucesso.
- Acessibilidade: contraste AA, foco visível, alvo de toque grande no celular.

## Estados obrigatorios (vale para toda tela e componente novo)
Desenhe cada tela em TODOS os estados, nao so com dados: carregando (esqueleto), vazio (com a proxima acao), erro (sem vermelho, com tentar de novo), com poucos dados, com muitos dados (lista longa, nome longo), sem permissao, bloqueado/desabilitado (com o motivo visivel), salvando e sucesso. Mostre cada estado em 1440 px e 390 px. Estado vazio e discreto: texto de corpo e um botao, sem titulo gigante.
Ja identificado para refazer: estados vazios da ficha do paciente (Prontuario e Rascunhos), hoje com texto grande e preto, pesado perto do resto.

## Como cada feature entra aqui
Para cada feature: status do back, rotas disponíveis (método, caminho, corpo, respostas, erros), telas/botões novos, estados, regras de acesso (quem vê) e o que NÃO mostrar.

---

## 00. Migração para o design system Praxis v4 (todas as telas)
**Status:** o dono mandou o AGENTE DE CÓDIGO fazer este bloco (2026-12-21), não o Claude Design. Plano em `docs/superpowers/plans/2026-12-21-design-system-praxis-v4-plan.md`. Nada a fazer no back.
**Fonte de verdade:** `docs/DESIGN-SYSTEM-PRAXIS-V4.md` (resumo, diferenças e tokens) e o arquivo `Praxis Brandbook v4.dc.html` (seções 15, 19 e 20). O contexto fixo acima passa a ser este novo sistema; o "intelly" e a paleta híbrida antigos ficam superados.
**O que muda em toda tela:** botão primário em pílula azul com texto preto; cartões com raio 20 px, sem sombra e sem borda; campos de 52 px com rótulo em negrito acima e raio 12; status por forma de ponto mais texto; erro sem vermelho; escrita conforme o tom de voz do manual; novos tokens em `frontend/src/styles/tokens.scss`.
**Navegação:** segue a seção 15 do manual (menu lateral de 196 px), decisão do agente por ser a estrutura escrita para o praxis.psi; trocar para pílula no topo é mudança só no shell se o dono quiser.
**Mantém:** Lucide e fontes hospedados no app (sem CDN nem Google Fonts); nada de dado do paciente em título de página; container até 96 rem e leitura até 72 rem.

---

## 80. Passaporte do Paciente
**Status do back:** NÃO feito. Contrato de rotas ainda não definido (será preenchido aqui quando o spec fechar).
**Telas previstas (rascunho de intenção, sujeito ao contrato):**
1. Paciente (pública, celular, sem login): formulário de triagem pré-sessão aberto por link de uso único. Estados: link válido, link expirado ou já usado, enviado com sucesso.
2. Psicólogo (app): botão "Enviar passaporte" na ficha do paciente (gera o link para copiar) e cartão "Resumo pré-sessão" na ficha, com o que o paciente respondeu e a data.
**Não mostrar:** o link completo em listas ou logs; respostas fora da ficha do paciente certo.
