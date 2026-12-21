# Prompt de telas (para o Claude Design)

Arquivo vivo. O agente de código faz só o BACK do praxis.psi. Toda mudança que precisar de tela nova, página, rota de front, botão ou alteração visual entra aqui, com o que o back já entrega. O dono copia o bloco da feature e manda ao Claude Design. Atualizar a cada task com efeito no front.

## Contexto fixo (vale para toda tela)
- Front: Angular 20, componentes standalone, Signals, zoneless. Pasta `frontend/`.
- Visual: `docs/DESIGN-SYSTEM.md` e `frontend/src/styles/tokens.scss`. Paleta híbrida da marca praxis: neutros claros, menu preto `#0B0B0C`, azul `#38B6FF` só em ação. Texto sobre o azul é SEMPRE preto (branco reprova contraste). Fonte Red Hat Display e Red Hat Text auto-hospedadas. Ícones Lucide por npm. Nada de CDN.
- Sigilo: nunca pôr texto clínico em URL, storage do navegador, console ou log. Nada de `innerHTML`. Sessão em cookie httpOnly com CSRF.
- Telas do app (psicólogo) usam a skill `impeccable`. Telas públicas do paciente: simples, celular primeiro, sem login, sem dado do psicólogo exposto.
- Estados obrigatórios em toda tela: carregando, vazio, erro (inclui 503 "muita demanda"), sucesso.
- Acessibilidade: contraste AA, foco visível, alvo de toque grande no celular.

## Como cada feature entra aqui
Para cada feature: status do back, rotas disponíveis (método, caminho, corpo, respostas, erros), telas/botões novos, estados, regras de acesso (quem vê) e o que NÃO mostrar.

---

## 00. Migração para o design system Praxis v4 (todas as telas)
**Status do back:** nada a fazer no back. É mudança só de front, pedida pelo dono em 2026-12-21.
**Fonte de verdade:** `docs/DESIGN-SYSTEM-PRAXIS-V4.md` (resumo, diferenças e tokens) e o arquivo `Praxis Brandbook v4.dc.html` (seções 15, 19 e 20). O contexto fixo acima passa a ser este novo sistema; o "intelly" e a paleta híbrida antigos ficam superados.
**O que muda em toda tela:** botão primário em pílula azul com texto preto; cartões com raio 20 px, sem sombra e sem borda; campos de 52 px com rótulo em negrito acima e raio 12; status por forma de ponto mais texto; erro sem vermelho; escrita conforme o tom de voz do manual; novos tokens em `frontend/src/styles/tokens.scss`.
**Navegação:** DECISÃO PENDENTE do dono (menu lateral atual de 196 px ou pílula no topo preto do sistema geral). Não mudar antes de ele decidir.
**Mantém:** Lucide e fontes hospedados no app (sem CDN nem Google Fonts); nada de dado do paciente em título de página; container até 96 rem e leitura até 72 rem.

---

## 80. Passaporte do Paciente
**Status do back:** NÃO feito. Contrato de rotas ainda não definido (será preenchido aqui quando o spec fechar).
**Telas previstas (rascunho de intenção, sujeito ao contrato):**
1. Paciente (pública, celular, sem login): formulário de triagem pré-sessão aberto por link de uso único. Estados: link válido, link expirado ou já usado, enviado com sucesso.
2. Psicólogo (app): botão "Enviar passaporte" na ficha do paciente (gera o link para copiar) e cartão "Resumo pré-sessão" na ficha, com o que o paciente respondeu e a data.
**Não mostrar:** o link completo em listas ou logs; respostas fora da ficha do paciente certo.

---

## 88. Mensageria por e-mail (tela ADMIN "E-mails")
**Status do back:** FEITO (branch `feat/mensageria-email`, 2026-12-21; revisado por Sonnet com mutantes). Rotas abaixo são as finais. Sem `PRAXIS_RESEND_API_KEY` no servidor o envio fica desligado e as mensagens ficam em FILA (a tela deve explicar isso). `POST /mensagens/reenviar` e o `GET` também ficam registrados na auditoria.
**Rotas (só ADMIN, resposta com `Cache-Control: no-store`):**
- `GET /mensagens` → lista (até 200): `{id, origem, destinatarioMascara, estado: FILA|ENVIADA|FALHA, tentativas, ultimoErro, criadoEm, enviadoEm}`. `origem` em M1: TESTE (depois RECUPERAR_SENHA, CONFIRMAR_EMAIL, CONVITE_EQUIPE, AVISO_LOGIN, CODIGO_ACESSO).
- `POST /mensagens/reenviar` (sem corpo) → `{enviadas, falhas, puladas}`.
- `POST /mensagens/teste` (sem corpo) → `{id, estado}`; envia ao e-mail do próprio ADMIN.
**Telas/botões previstos:** página ADMIN "E-mails" (item no menu da conta ou na área de Equipe, só ADMIN): lista com status por forma de ponto + texto (FILA = contorno, ENVIADA = preto, FALHA = quadrado vazado), destinatário mascarado, tentativas e último erro curto; botões "Enviar e-mail de teste" (secundário) e "Reenviar pendentes" (primário, uma vez por área); estados carregando, vazio ("Nenhum e-mail enviado ainda."), erro com "Tentar de novo"; toast "E-mail de teste enviado." ou aviso quando o envio estiver desligado ("O envio de e-mails ainda não está ativo neste ambiente.").
**Não mostrar:** assunto, corpo nem e-mail completo do destinatário (a API não devolve); nada de dado de paciente.
