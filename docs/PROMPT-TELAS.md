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

---

## 81. Retornos a Vencer
**Status do back:** FEITO na branch `feat/retornos-a-vencer` (revisão final de mutantes e merge na `develop` ficam com o coordenador). Contrato abaixo lido no código (`backend/src/retornos/`) e exercitado de verdade nos e2es e com curl real (registro → lista → apagar → prazo → exportar); nada aqui é presumido. O FRONT não é feito por nós — o dono manda este bloco ao Claude Design.
**Rotas (prefixo direto, sem /api):**
1. `POST /pacientes/:pacienteId/sessoes-manuais` (Bearer; senha provisória = 403) → corpo `{realizadaEm}`, só data pura `AAAA-MM-DD` (data-hora cai em `400 "realizadaEm deve ser AAAA-MM-DD"`). Janela: `hoje ≥ data ≥ hoje − 2 anos` (por dia). → `201 {id, realizadaEm}` — o `realizadaEm` volta como `AAAA-MM-DDT00:00:00.000Z`. Erros: `400 "Data invalida"` (futura ou maior que 2 anos; o corpo não ecoa a data), `404 "Paciente nao encontrado"` (inexistente, de outro psicólogo, de outra clínica ou anonimizado — sempre o MESMO corpo), `400` para `pacienteId` sem UUID. Registro não se edita: apaga e refaz.
2. `DELETE /pacientes/:pacienteId/sessoes-manuais/:id` (Bearer) → `204` sem corpo. Dois 404 distintos: `"Paciente nao encontrado"` (paciente não é seu) e `"Sessao manual nao encontrada"` (id inexistente, de colega ou de outro paciente).
3. `GET /retornos-a-vencer` (Bearer) → `200 {retornoDias, itens: [{pacienteId, nome, ultimaSessaoEm, diasSemSessao, faltas30d, motivo, mensagemPronta}]}`. `retornoDias` é o prazo atual (mostrar no topo). `ultimaSessaoEm` vem em ISO completo ou `null`; `diasSemSessao` é inteiro ou `null`; `motivo` é `SEM_SESSAO`, `FALTAS` ou `AMBOS`. A lista já vem ordenada (mais vencida primeiro: `diasSemSessao` desc, empate por `faltas30d` desc), no máximo 200 itens. As regras já vêm resolvidas do back — o front não recalcula nada: `SEM_SESSAO` = última sessão (compromisso REALIZADO da agenda ou registro manual, a mais recente das duas) passou do prazo com folga (exatamente 30 dias NÃO entra); `FALTAS` = 2 ou mais `FALTOU` nos últimos 30 dias; `AMBOS` = as duas. Paciente sem sessão E sem faltas nunca aparece; paciente só com faltas aparece com `ultimaSessaoEm: null` e `diasSemSessao: null` (motivo `FALTAS` — trate nulos na tela). `mensagemPronta` é texto FIXO com só nome e contagem de dias — nada clínico, nenhum canal prescrito.
4. `PATCH /eu/retorno-dias` (Bearer) → corpo `{retornoDias}` inteiro de 7 a 365 → `200 {retornoDias}`. Fora da faixa ou não inteiro = `400`. Padrão 30. O `GET /eu` do auth NÃO devolve o campo: quem mostra o prazo é a rota 3.
**LGPD (já resolvidas no back):** a exportação `GET /pacientes/:id/exportar` inclui `sessoesManuais: [{realizadaEm}]` no mesmo formato ISO do `201`; a anonimização PRESERVA as linhas de registro manual (datas sozinhas não identificam) e POST no paciente anonimizado cai no `404` padrão.
**O que o back NÃO tem:** nenhum `GET` que liste os registros manuais de um paciente. A ficha oferece o botão "Registrar sessão"; não há tela de histórico/edição de registros (para apagar é preciso o `id` que o `POST` devolveu — nada de listar "de trás para frente").
**Telas:**
1. Página "Retornos" (app do psicólogo): lista de itens com nome, motivo, dias sem sessão e faltas dos últimos 30 dias, com botão "Copiar mensagem" (a `mensagemPronta` vai para a área de transferência, com confirmação curta; o texto pode aparecer na tela). O prazo atual (`retornoDias`) aparece no topo. Estado vazio discreto explicando: "registre sessões ou use a agenda para ver retornos". Estados padrão: carregando (esqueleto), vazio, erro (inclui 503 "muita demanda"), sucesso.
2. Conta: campo "Prazo de retorno (dias)" — inteiro 7–365, padrão 30, salva no `PATCH /eu/retorno-dias` (estado salvando; erro 400 sem vermelho, com o motivo da faixa).
3. Ficha do paciente: botão "Registrar sessão" — escolha de data (nunca futura), chama a rota 1.
**Regras de acesso:** só o psicólogo DONO vê os próprios pacientes aqui — nem o ADMIN da clínica vê paciente de colega (o RLS é por psicólogo, decisão registrada no spec). Registro manual: criação e apagar só do dono; colega não vê.
**Não mostrar:** a `mensagemPronta` fora do ato de copiar (nada de WhatsApp, envio automático ou edição de modelo de mensagem) — sem canal, sem promessa; texto clínico em URL, storage, console ou log (a mensagem leva o nome do paciente: nada disso vai para storage do navegador); contagem de dias própria do front (quem calcula é o back, com o prazo do psicólogo); histórico de registros manuais (não existe rota); `clinicaId`/`psicologoId` em lugar nenhum.
