# praxis.psi — Passaporte do Paciente (item 80)

**Data:** 2026-12-24
**Status:** aguardando revisão do dono do projeto
**Branch de trabalho:** `feat/passaporte-paciente` (de `develop`)

## 1. Contexto e objetivo

Psicólogo atende paciente de semanas em semanas e chega à sessão sem saber como o
paciente chegou até ali. O Passaporte do Paciente é um formulário de triagem
pré-sessão que o **paciente preenche no celular**, sem criar conta, por link de
uso único — o mesmo padrão já construído e testado do termo de consentimento por
link (item 22). O psicólogo recebe o link para copiar e lê as respostas na ficha
do paciente antes da sessão.

É o primeiro item da Fase 9 (ideias inspiradas no RecFlow, ordem decidida pelo
dono em 2026-12-21). Reusa o módulo `convite-consentimento` como modelo de
arquitetura, sem modificá-lo.

## 2. Decisões do dono (2026-12-24, registradas)

1. **Conteúdo fixo e enxuto:** as perguntas são fixas no código, definidas por
   este spec. O psicólogo NÃO monta formulário customizado.
2. **Validade igual ao consentimento:** link de uso único, expira em 7 dias,
   token de 256 bits com só o hash no banco.
3. **Reenvio sempre permitido:** o psicólogo pode enviar um novo passaporte a
   qualquer momento; cada convite aceita no máximo **uma** resposta; cada
   resposta fica guardada com data, na ficha e na linha do tempo.

## 3. Escopo

**Dentro:**
- Backend: módulo `passaporte/` com convite por link, formulário público sem
  login, respostas cifradas por clínica, append-only.
- Rotas do psicólogo para criar convite e listar respostas.
- Integração com auditoria, exportação/exclusão LGPD (item 26) e limpeza de
  teste (`apagarClinicas`).
- Contrato de rotas no bloco 80 de `docs/PROMPT-TELAS.md` para o Claude Design.

**Fora (YAGNI):**
- Front (regra do dono de 2026-12-21: o agente de código não faz front).
- Perguntas customizadas por psicólogo ou por sessão.
- Lembretes por e-mail ao paciente (dependem da mensageria, item 88, ainda sem
  merge).
- Envio automático antes de toda sessão; o envio é manual, botão na ficha.
- Gráficos de evolução das notas (é o item 83; os dados deste spec é que o
  alimentarão).

## 4. O formulário (fixo)

Respondido pelo paciente, numa tela pública, mobile-first:

| Campo | Tipo | Limite |
|---|---|---|
| Como você está em geral | nota 0–10 | obrigatório |
| Sono | nota 0–10 | obrigatório |
| Apetite | nota 0–10 | obrigatório |
| O que você quer trazer na sessão de hoje | texto livre | até 2 000 caracteres, opcional |
| Acontecimentos da semana | texto livre | até 2 000 caracteres, opcional |

Notas 0–10, sem descrição por número (o psicólogo interpreta na sessão). Os
rótulos exatos em português ficam no código do módulo, com os mesmos padrões de
escrita do app (sem emoji, caixa de frase).

## 5. Modelo de dados

Duas tabelas novas no `backend/prisma/schema.prisma`, seguindo `docs/ACESSO.md`
(colunas `clinicaId`/`psicologoId`, FKs compostas incluindo o dono, RLS
ENABLE + FORCE, grants mínimos por coluna).

### 5.1 `PassaporteConvite`

Espelho de `ConviteConsentimento`:

- `id` (uuid), `clinicaId`, `psicologoId`, `pacienteId` (FK composta ao
  paciente com `onDelete: Restrict`)
- `tokenHash` `@unique` — SHA-256 do token de 256 bits gerado no app; o token
  puro só existe no link entregue ao psicólogo, nunca no banco nem em log
- `estado`: `PENDENTE` | `USADO` | `CANCELADO` (mesma máquina do convite de
  consentimento; "expirado" é lido de `expiraEm <= agora`, não gravado). Passos
  de estado com UPDATE condicional `WHERE estado = 'PENDENTE'`.
- `expiraEm` (criadoEm + 7 dias), `criadoEm`, `usadoEm`
- `@@unique([id, pacienteId, psicologoId, clinicaId])` e índice
  `[clinicaId, psicologoId, pacienteId, criadoEm]`
- **Convite PENDENTE é substituído:** enviar um novo passaporte marca o
  PENDENTE anterior como `CANCELADO` (mesma regra e índice único parcial do
  convite de consentimento; UPDATE condicional). Resultado: sempre há no máximo
  **um link ativo** por paciente ("um por sessão"), e o reenvio é sempre
  permitido — a decisão 3 do dono.

### 5.2 `PassaporteResposta`

Histórico append-only (policies separadas; trigger barra `UPDATE` e `DELETE`,
com o desvio `app.limpeza_de_teste` só para DELETE pelo dono, como
`Documento`/`Consentimento`):

- `id` — **gerado no app antes do INSERT** (exigência do AAD da criptografia)
- `clinicaId`, `psicologoId`, `pacienteId`, `conviteId` (FK composta ao convite
  incluindo o dono)
- Cinco colunas cifradas com a chave da clínica via `aadDe(tabela, coluna, id,
  psicologoId)`, formato `v1.<kid>.<iv>.<tag>.<ct>`: `comoEstaCifrado`,
  `sonoCifrado`, `apetiteCifrado`, `trazerCifrado`, `semanaCifrado`. As notas
  0–10 também vão cifradas (são estado clínico; não há valor em deixá-las em
  claro e a criptografia é por linha, não por coluna).
- As colunas `*Cifrado` **nunca** saem por nenhuma rota; a API devolve só o
  texto decifrado para o psicólogo dono.
- `@@unique([conviteId, pacienteId, psicologoId])` — uma resposta por convite
  (duas entregas concorrentes no mesmo token colidem em 409, mesmo padrão de
  `Consentimento.conviteId`)
- `@@unique([id, pacienteId, psicologoId, clinicaId])` para FKs futuras
- Nenhum DELETE próprio: a resposta vive enquanto o paciente existir.

## 6. Rotas

Prefixo e guardas como nos módulos vizinhos. Erros 404 idênticos para recurso
inexistente e alheio em toda rota autenticada.

### 6.1 Psicólogo (autenticado, `runComoUsuario`, bloqueado para senha provisória)

Controladora aninhada `pacientes/:pacienteId/passaportes`, no padrão de
`pacientes/:pacienteId/convites-consentimento`:

- `POST /pacientes/:pacienteId/passaportes` — cria o convite. Corpo vazio.
  Cancela o PENDENTE anterior (§5.1). Resposta `201 { id, link, expiraEm }`
  (mesmo formato do convite de consentimento) — o link completo
  (`{PRAXIS_APP_URL}/passaporte/{token}`) é devolvido **uma única vez**, para o
  psicólogo copiar; nunca aparece em nenhuma listagem nem em log. Auditoria
  `ENVIOU_PASSAPORTE` (e `CANCELOU_PASSAPORTE` se havia PENDENTE), sem
  conteúdo, na mesma transação.
- `GET /pacientes/:pacienteId/passaportes` — lista só as **respostas** do
  paciente (convites sem resposta não aparecem): `[{ id, respondidoEm,
  comoEsta, sono, apetite, trazer, semana }]`, mais recentes primeiro, texto
  decifrado, até 20 (mesmo teto `LISTA_MAX` do convite; mais que isso é item
  futuro). Leitura simples do dono não audita, como a leitura de documentos.
- `POST /pacientes/:pacienteId/passaportes/:id/cancelar` — cancela o PENDENTE
  (espelho do cancelar do consentimento), para o psicólogo revogar um link
  enviado por engano.

### 6.2 Público (sem login, mesmo guarda do `consentimento-publico`)

- `GET /publico/passaporte/:token` — estado do link:
  - válido → `200 { valido: true, psicologo: <nome>, expiraEm }` (primeiro nome
    do psicólogo que emitiu, para o paciente saber de onde veio; **nunca** o
    nome do paciente, que quem tem o link já é)
  - inexistente, usado, cancelado, expirado ou de clínica desconhecida → `404`
    com o mesmo corpo `{ message: 'Link invalido ou expirado' }` (`LINK_INVALIDO`),
    sem distinguir os casos, como o termo por link (sem oráculo)
- `POST /publico/passaporte/:token` — entrega a resposta:
  - corpo `{ comoEsta, sono, apetite, trazer?, semana? }`, notas inteiras 0–10
    validadas no servidor, textos com teto de 2 000 caracteres
  - `201` → enviado; marca o convite `USADO` com UPDATE condicional; o segundo
    POST no mesmo token recebe o mesmo `404` genérico
  - limite de requisições por token e por IP igual ao do consentimento público;
    nenhum texto do formulário vai para log
  - o POST grava auditoria `PASSAPORTE_RESPONDIDO` (sem conteúdo) na mesma
    transação

### 6.3 Política de acesso (RLS)

- `PassaporteConvite` e `PassaporteResposta`: policy do psicólogo dono
  (`psicologo_proprio`), padrão `docs/ACESSO.md`; o ADMIN da clínica **não** lê
  respostas de colega (mesma regra do prontuário).
- Acesso público: leitura/escrita do convite por `tokenHash` via
  `TenantPrismaService` (único lugar com `set_config`), com policy específica
  por hash — espelho exato do convite de consentimento. O INSERT da resposta é
  feito pelo papel do app com a policy do convite no contexto; teste prova que
  **sem** contexto de clínica a leitura é zero linhas.

## 7. LGPD, retenção e limpeza

- **Criptografia:** resposta de passaporte é dado clínico → mesma chave por
  clínica, mesmo rótulo HKDF congelado, mesmo `aadDe`. Teste exigido: copiar o
  valor cifrado de uma linha para outra faz a leitura falhar.
- **Retenção:** NÃO entra no descarte de rascunhos de 7 dias (não é rascunho de
  documento; é registro do próprio paciente). Só sai do sistema pela exclusão
  (item 26) — ver abaixo.
- **Exclusão/exportação (item 26):** estender `anonimizar_paciente` e
  `GET /pacientes/:id/exportar` para as duas tabelas novas, seguindo o
  tratamento que `Documento` já recebe (tombstone/anonimização na exclusão;
  respostas decifradas no JSON da exportação, com o mesmo aviso de que o JSON
  não é cifrado).
- **Limpeza de teste:** acrescentar as duas tabelas a `apagarClinicas` em
  `backend/test/acesso-owner.ts`, na ordem das FKs.
- **Migration:** `prisma migrate deploy` como `praxis_owner`, com as policies e
  o trigger no mesmo SQL das tabelas; checksum conferido.

## 8. Linha do tempo e ficha (front, via PROMPT-TELAS)

Nada de front neste repo por decisão do dono. Ao fechar o back, o bloco 80 de
`docs/PROMPT-TELAS.md` é atualizado com: o contrato de rotas acima, o botão
"Enviar passaporte" na ficha (mostra o link uma vez para copiar), o cartão
"Resumo pré-sessão" com as respostas mais recentes e a data, e os estados da
página pública (válido, enviado, expirado/usado). A página pública do
passaporte entra na lista de telas sem login do design system v4.

## 9. Segurança e testes

Itens que tocam token público, criptografia e RLS → **revisor Sonnet
obrigatório, com mutantes** (regra do dono):

- Unit: validação de notas/textos, máquina de estados do convite (duas entregas
  concorrentes → uma resposta), expiração, `aadDe` dos cinco campos.
- E2E: fluxo completo convite → link → POST público → leitura na ficha; 404
  idêntico para token inexistente/usado/expirado; psicólogo A não cria nem lê
  passaporte de paciente de B (404 idêntico); ADMIN não lê resposta de colega;
  leitura sem contexto de clínica = zero linhas; UPDATE/DELETE na resposta
  barrados pelo trigger; exportação e anonimização cobrem as tabelas novas.
- Mutantes mínimos do contrato: remover RLS FORCE da resposta, remover o
  UPDATE condicional do convite, trocar o AAD de um campo, logar texto do
  formulário — cada um derruba um teste.
- `docs/SEGURANCA-AFIRMACOES.md` e a página `/seguranca` (conteúdo em
  `seguranca.conteudo.ts`): atualizar se alguma afirmação mudar (o texto sobre
  o que é cifrado passa a incluir as respostas de passaporte).

## 10. Critério de pronto

- Gates verdes: back `build`, `lint`, `format:check`, unit, e2e (paralelo +
  serial), `scan:segredos`.
- Fluxo manual exercitado uma vez com o backend real (criar convite via API,
  abrir o token com `curl`, POSTAR resposta, listar na ficha).
- Bloco 80 do `PROMPT-TELAS` preenchido com o contrato real.
- `graphify update .` rodado antes do commit; checkboxes de `docs/FEATURES.md`
  (item 80) e `docs/HANDOFF.md` atualizados.
