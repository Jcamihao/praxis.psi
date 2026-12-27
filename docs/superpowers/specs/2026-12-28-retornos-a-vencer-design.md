# praxis.psi — Retornos a Vencer (item 81)

**Data:** 2026-12-28
**Status:** aguardando revisão do dono do projeto
**Branch de trabalho:** `feat/retornos-a-vencer` (de `develop`)

## 1. Contexto e objetivo

Psicólogo perde paciente por silêncio: entre sessões espaçadas, o "vou retomar depois" vira abandono. O item 81 dá ao psicólogo uma lista dos seus pacientes **em risco de sumir** — quem está há muitos dias sem sessão e quem faltou demais — cada um com uma mensagem pronta apenas para **copiar** (sem WhatsApp, sem envio automático: decisão do dono, 2026-12-21 — WhatsApp está desligado por enquanto).

É o segundo item da Fase 9 (ordem decidida pelo dono). Reusa agenda (`Compromisso`), pacientes e os padrões de acesso de `docs/ACESSO.md`.

## 2. Decisões do dono (2026-12-28, registradas)

1. **Fonte da verdade dupla:** última sessão vem da agenda (compromissos `REALIZADO`) **e** de registro manual na ficha — para psicólogos que ainda não usam a agenda (o OAuth real do Google segue pendente).
2. **Prazo:** padrão **30 dias**, ajustável pelo psicólogo (um número só, dele).
3. **Faltas:** **2+ compromissos `FALTOU` nos últimos 30 dias** levam o paciente para a lista.

## 3. Escopo

**Dentro:**
- Backend: tabela `SessaoManual`, coluna `Psicologo.retornoDias`, rotas de lista e de registro manual, mensagens prontas fixas no código.
- Contrato de tela no bloco 81 de `docs/PROMPT-TELAS.md`.

**Fora (YAGNI):**
- Front (regra do dono: agente não faz front).
- Envio de mensagem por qualquer canal; lembrete automático; regra por paciente (é um único número por psicólogo); CRM de follow-up.
- Marcar compromisso como REALIZADO/FALTOU em massa (rota de desfecho da agenda já existe).

## 4. Regras da lista

Última sessão de um paciente = a data mais recente entre:
- `Compromisso` do psicólogo com `estado = 'REALIZADO'` (usa `inicio`); e
- `SessaoManual` do psicólogo (usa `realizadaEm`).

Um paciente entra na lista quando:
- **`SEM_SESSAO`:** tem pelo menos uma sessão registrada (agenda ou manual) **e** faz mais de `retornoDias` dias que a última sessão. Paciente sem nenhuma sessão registrada **nunca** entra (a primeira sessão ainda não aconteceu; "retorno" é o que vence depois de existir); **ou**
- **`FALTAS`:** tem 2 ou mais compromissos `estado = 'FALTOU'` com `inicio` nos últimos 30 dias, independentemente de ter sessões.

Os dois motivos podem coexistir (motivo composto `AMBOS`). Ordenação: mais urgente primeiro — `diasSemSessao` decrescente; entre iguais, mais faltas primeiro. Teto de 200 pacientes na resposta (padrão dos tetos do app; acima disso, aviso "reduza o prazo ou revise a lista").

O psicólogo ADMIN vê apenas os próprios pacientes (padrão `psicologo_proprio`, igual ao prontuário).

## 5. Mensagens prontas (texto vai no código; dono revisa aqui)

Campo `mensagemPronta` em cada item da lista; texto simples, tom Praxis, sem canal prescrito:

- `SEM_SESSAO` / `AMBOS`:
  > Oi, {nome}! Faz {dias} dias desde a nossa última conversa. Se fizer sentido a gente retomar, é só me responder e a gente marca um horário.
- `FALTAS`:
  > Oi, {nome}! Notei que as duas últimas sessões não deram certo. Se ainda quiser retomar, me diga um horário que funciona para você.

Nenhum dado clínico entra na mensagem (nome e contagem de dias apenas). A responsabilidade de enviar é do psicólogo; o app não envia nada.

## 6. Modelo de dados

### 6.1 `SessaoManual` (nova)

| Coluna | Nota |
|---|---|
| `id` (uuid, gerado no app) | |
| `clinicaId`, `psicologoId`, `pacienteId` | FK composta ao `Paciente` com dono, `onDelete: Restrict`, padrão `docs/ACESSO.md` |
| `realizadaEm` `TIMESTAMP(3)` | data da sessão registrada manualmente |
| `criadoEm` | default now |

- RLS ENABLE + FORCE; policies do psicólogo dono: SELECT, INSERT e **DELETE do próprio** — escolha explícita: registro administrativo (data digitada errada se corrige apagando e registrando de novo), não prontuário; a trilha de quem registrou/excluiu fica na `Auditoria`. Índice `(clinicaId, psicologoId, pacienteId, realizadaEm desc)`.
- **Não** é append-only (sem trigger de imutabilidade), mas recebe o trigger compartilhado `paciente_excluido_barreira_insert` (paciente anonimizado não ganha linha nova), como as outras filhas.
- **Sem criptografia:** são apenas datas, em claro, igual a `Compromisso.inicio` (consistência com o que já existe; a identidade do paciente continua protegida pelo RLS e pela anonimização).
- Grants `praxis_app`: SELECT, INSERT, DELETE (sem UPDATE — registro não se edita, refaz).

### 6.2 `Psicologo.retornoDias` (coluna nova)

`INTEGER NOT NULL DEFAULT 30` com `CHECK (retornoDias BETWEEN 7 AND 365)`. UPDATE permitido ao próprio psicólogo pela policy existente da sua linha (mesmo caminho de grants atuais; conferir na migration e ampliar o `GRANT UPDATE` da coluna se preciso).

## 7. Rotas (módulo novo `retornos/`)

Autenticadas, `runComoUsuario`, 404 idêntico para paciente inexistente/alheio, sem `@PermiteSenhaProvisoria` (metadado de paciente; mesma régua das rotas clínicas).

- `GET /retornos-a-vencer` → `200 { retornoDias, itens: [{ pacienteId, nome, ultimaSessaoEm|null, diasSemSessao|null, faltas30d, motivo: 'SEM_SESSAO'|'FALTAS'|'AMBOS', mensagemPronta }] }`. Nome decifrado no serviço (mesmo caminho da lista de pacientes; teto 500 pacientes lidos → 200 itens devolvidos). Sem auditoria (leitura simples).
- `POST /pacientes/:pacienteId/sessoes-manuais` corpo `{ realizadaEm }` (ISO; válido: `≤ hoje` e `≥ hoje − 2 anos`) → `201 { id, realizadaEm }`; auditoria `REGISTROU_SESSAO_MANUAL` na mesma transação. 400 fora dos limites.
- `DELETE /pacientes/:pacienteId/sessoes-manuais/:id` → `204`; 404 idêntico para linha alheia/inexistente; auditoria `APAGOU_SESSAO_MANUAL`.
- `PATCH /eu/retorno-dias` corpo `{ retornoDias }` (int 7–365) → `200 { retornoDias }`; auditoria `AJUSTOU_RETORNO_DIAS`. Sem conteúdo, só o número.

Limite anti-abuso: as rotas do módulo herdam os tetos globais do app (5 concorrentes / 300 por minuto por psicólogo); registro manual não precisa de throttler próprio.

## 8. LGPD, retenção e limpeza

- `SessaoManual` é metadado do paciente: **não entra** no descarte de rascunhos; na exclusão por anonimização segue o tratamento de `Compromisso` (linha preservada — datas não identificam sem o paciente, que vira tombstone; inserção nova barrada pelo trigger compartilhado).
- Exportação (item 26): adicionar `sessoesManuais: [{ realizadaEm }]` ao JSON do paciente (metadado, mesmo regime do restante).
- `apagarClinicas`: deletar `SessaoManual` antes de `Paciente` (ordem das FKs).
- Página `/seguranca` e `SEGURANCA-AFIRMACOES.md`: nenhuma afirmação muda (sem novo dado cifrado); conferir se a paridade continua verde sem editar.

## 9. Segurança e testes

Revisor Sonnet-equivalente obrigatório com mutantes (RLS + rota de escrita nova):

- Unit: validação de datas (hoje+1 ano → 400; 2 anos+1 dia → 400), cálculo dos motivos (sem sessão com e sem histórico; faltas 1 vs 2 vs 3; janela de 30 dias exata nos bordos), ordenação e teto, mensagens montadas com nome/dias corretos e **sem** texto clínico.
- E2E: fluxo registro → lista mostra → apagar some; paciente sem histórico nunca aparece mesmo com 900 dias de cadastro; `AMBOS` quando se aplicam; ADMIN não vê colega; psicólogo B não registra no paciente de A (404 idêntico); leitura sem contexto de clínica = zero linhas; DELETE em linha de colega = 404; paciente anonimizado rejeita `POST` novo; `PATCH /eu/retorno-dias` respeita 7–365; exportação inclui `sessoesManuais`.
- Mutantes mínimos: remover FORCE RLS de `SessaoManual`; trocar a janela de 30 dias por 365 no SQL das faltas; remover o guard de paciente-anonimizado da inserção; aceitar `realizadaEm` futuro; remover o teto 200. Cada um derruba um teste.

## 10. Front (via PROMPT-TELAS, bloco 81)

Bloco novo em `docs/PROMPT-TELAS.md` com: tela "Retornos" (lista com motivo, dias, faltas e botão copiar mensagem; estado vazio explicando "registre sessões ou use a agenda para ver retornos"), campo de configuração do prazo na conta, e ação "Registrar sessão" na ficha do paciente. Estados obrigatórios do padrão (carregando, vazio, erro) — nada disso é feito pelo agente de código.

## 11. Critério de pronto

- Gates verdes: back `build`, `lint`, `format:check`, unit, e2e (paralelo + serial), `scan:segredos`; front não é tocado nesta feature.
- Fluxo manual exercitado com backend real (`curl`: registro → lista → apagar; `PATCH` do prazo).
- Bloco 81 do `PROMPT-TELAS` preenchido com o contrato real; `docs/FEATURES.md` item 81 `[x]`; `docs/HANDOFF.md` atualizado (Branch de trabalho, Onde parou, 0.1-C).
- `graphify update .` antes dos commits.
