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
**Status do back:** FEITO na branch `feat/passaporte-paciente` (merge na `develop` a caminho). Contrato abaixo foi conferido no código (`backend/src/passaporte/`) e exercitado com curl real; nada aqui é presumido.
**Rotas (prefixo direto, sem /api):**
1. `POST /pacientes/:pacienteId/passaportes` (Bearer; senha provisória = 403). Sem corpo. → `201 {id, link, expiraEm}`. O `link` (`https://<PRAXIS_APP_URL>/passaporte/<token>`) só aparece NESTA resposta, uma vez: o banco guarda só o hash. Convite dura 7 dias. Convite PENDENTE anterior vira `CANCELADO` sozinho ao criar outro. Erros: `404 "Paciente nao encontrado"` (inexistente, de outro psicólogo ou excluído — sempre o MESMO corpo), `400` para `pacienteId` sem UUID, `409 "O convite mudou enquanto voce enviava. Tente de novo."` (corrida: o paciente respondeu no meio).
2. `POST /pacientes/:pacienteId/passaportes/:id/cancelar` (Bearer). Sem corpo → `200 {id, estado:"CANCELADO"}`. Só convite PENDENTE cancela: inexistente, alheio ou já usado/cancelado = `404 "Passaporte nao encontrado"`.
3. `GET /pacientes/:pacienteId/passaportes` (Bearer) → `200 [{id, respondidoEm, comoEsta, sono, apetite, trazer, semana}]` decifrado, mais recente primeiro, no máximo 20. Só respostas já entregues (convite USADO): sem convite, PENDENTE ou CANCELADO = `200 []`. `trazer`/`semana` chegam como string vazia quando o paciente não escreveu. Erros iguais aos da rota 1.
4. `GET /publico/passaporte/:token` (SEM login, celular primeiro) → `200 {clinica, psicologo, expiraEm}` (nome da clínica, nome do psicólogo e prazo — nunca dados do paciente). Token desconhecido, expirado, cancelado ou já usado = sempre o MESMO `404 {message:"Link invalido ou expirado"}`. Com muitos acessos do mesmo IP: `429` (estado "muita demanda").
5. `POST /publico/passaporte/:token` (SEM login) → corpo `{comoEsta, sono, apetite, trazer?, semana?}`: as três notas são inteiros obrigatórios de 0 a 10; os textos são opcionais até 2000 caracteres. → `201 {ok:true}`. Corpo inválido = `400` (a mensagem nunca ecoa o que o paciente digitou). Link que não vale = o mesmo `404` da rota 4 — inclusive no segundo envio: link é de uso único.
**Telas:**
1. Paciente (pública, celular, sem login): formulário de triagem pré-sessão aberto por link de uso único. Estados: carregando; link válido (mostra clínica, psicólogo e prazo `expiraEm`); expirado/já usado/inválido (a frase única "Link invalido ou expirado", sem distinguir o motivo); enviado com sucesso (fim — sem editar); 429 "muita demanda, tente de novo".
2. Psicólogo (app): botão "Enviar passaporte" na ficha do paciente (gera o link para copiar UMA vez, com o prazo visível), cancelamento do convite PENDENTE, e cartão "Resumo pré-sessão" na ficha com as respostas decifradas (notas 0–10, textos, data), mais recente primeiro, teto de 20 — estado vazio discreto enquanto ninguém respondeu.
**Regras de acesso:** rotas 1–3 só para usuário autenticado da clínica dona (PSICOLOGO ou ADMIN do paciente); rotas 4–5 sem sessão alguma.
**Não mostrar:** o link completo (ou o token) em listas, histórico, logs ou storage do navegador — só na resposta do POST que o criou, para copiar; respostas fora da ficha do paciente certo; nenhuma variação de mensagem para link morto (é sempre a mesma 404, de propósito).
