# Retornos a Vencer (item 81) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (regra do dono: dev no modelo barato disponível → revisor no modelo forte com mutantes → conferência do orquestrador; UM subagente por vez). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** lista "Retornos a Vencer" do psicólogo (sem sessão há N dias ou 2+ faltas em 30 dias) com mensagem pronta para copiar, alimentada pela agenda e por registro manual de sessão na ficha.

**Architecture:** módulo `src/retornos/` no backend; tabela nova `SessaoManual` (metadado administrativo, DELETE do próprio, trigger compartilhado de paciente-anonimizado) + coluna `Psicologo.retornoDias`; a lista combina `Compromisso(REALIZADO/FALTOU)` com `SessaoManual` em SQL dentro de `runComoUsuario`. Front NÃO é feito aqui: contrato vai para o bloco 81 de `docs/PROMPT-TELAS.md`.

**Tech Stack:** NestJS 11, Prisma 6 (Postgres 16), Jest (unit + e2e), sem dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-28-retornos-a-vencer-design.md` (ler antes de qualquer task; conflitos resolvem contra o spec)

**Padrão-modelo (ler antes da Task 1):**
- `backend/prisma/migrations/20261224120000_passaporte/migration.sql` (RLS/policies/grants) e o trigger `paciente_excluido_barreira_insert` em `20261110120000_anonimizar_paciente/migration.sql` (aplicação por tabela filha)
- `backend/src/pacientes/pacientes.service.ts` (lista com nome decifrado, teto 500, exigirPaciente, exportar)
- `backend/src/passaporte/` (módulo pequeno mais recente: controller+service+module+specs)

## Global Constraints

- Banco de dev: `docker compose up -d` na raiz (Postgres 16, `127.0.0.1:5436`, roles `praxis_*`). Migrations só com `DATABASE_URL_OWNER=postgresql://praxis_owner:praxis_owner@localhost:5436/praxis_psi npx prisma migrate deploy`. NUNCA `migrate reset`, `db push --force-reset`, `--shadow-database-url`, `down -v`.
- Tabela nova: `clinicaId`/`psicologoId`, FK composta ao `Paciente` incluindo o dono (`onDelete Restrict`), RLS ENABLE+FORCE, grants mínimos por coluna, `set_config` só em `tenant-prisma.service.ts` (não criar novo contexto — nenhum acesso sem login aqui).
- Datas: usar `relogio` de `src/comum/relogio.ts` (nunca `new Date()` direto em regra de negócio).
- Auditoria na MESMA transação via `AuditoriaService.registrar`; sem dado clínico em log/auditoria/mensagem.
- 404 idêntico para inexistente e alheio em toda rota nova; rotas sem `@PermiteSenhaProvisoria`; nenhuma rota pública neste item.
- Commits em português, um por task, `git add` com caminhos explícitos, sem `--amend`/`reset`/`rebase`. `graphify update .` antes de cada commit (nunca dois em paralelo).
- Gates por task: `backend/`: `npm run build`, `npm run lint`, `npm run format:check`, `npm test`, e2e da task via `npx jest --config ./test/jest-e2e.json <nome>`; suítes com `TRUNCATE`/DDL vão para `test/jest-e2e-serial.json`.
- Baseline conhecido nesta máquina: unit `criptografia.module.spec.ts` "sem PRAXIS_MASTER_KEY" falha pré-existente — única falha permitida.

## Review Focus

1. **Bordos das janelas** (Task 3): `SEM_SESSAO` exige `diasSemSessao > retornoDias` (30 exatos NÃO entra); `FALTAS` conta `FALTOU` com `inicio >= agora − 30 dias` (o exato 30º dia CONTAM). Os dois testes fixam os dois bordos, que são de semântica oposta por decisão de design (prazo "mais de N dias" vs janela "últimos 30").
2. **Sem histórico nunca vira vencido** (Task 3): paciente com cadastro antigo e zero sessões (só ou + 1 falta) não aparece por `SEM_SESSAO`; só `FALTAS` pode trazê-lo.
3. **RealizadaEm futuro/velho** (Task 2): `> hoje` ou `< hoje − 2 anos` → 400; `= hoje` exato vale.
4. **DELETE alheio** (Task 2): sessão manual de outro psicólogo → o MESMO 404 de inexistente, sem "não pode apagar".
5. **ADMIN não vê colega** (Task 3): lista nunca contém paciente de colega, nem como contagem.

---

## Task 1: Migration — `SessaoManual` + `Psicologo.retornoDias`

**Files:**
- Modify: `backend/prisma/schema.prisma` (model `SessaoManual`; campo `retornoDias Int @default(30)` em `Psicologo`; relação em `Paciente`)
- Create: `backend/prisma/migrations/20261228120000_retornos/migration.sql`
- Test: `backend/test/retornos-rls.e2e-spec.ts` (grupo paralelo, cleanup `apagarClinicas`, sem `TRUNCATE`)

**Interfaces:**
- Produz: tabela com colunas `id TEXT PK` (gerado no app), `clinicaId`, `psicologoId`, `pacienteId`, `realizadaEm TIMESTAMP(3)`, `criadoEm`; índices/RLS abaixo; `Psicologo."retornoDias" INTEGER NOT NULL DEFAULT 30` com `CHECK (retornoDias BETWEEN 7 AND 365)`.

**Migration (espelhar o SQL do passaporte, linha a linha onde aplicar):**
- `CREATE TABLE "SessaoManual"` + FK composta a `Paciente(id,psicologoId,clinicaId)` RESTRICT; índice `(clinicaId, psicologoId, pacienteId, realizadaEm DESC)`.
- `REVOKE ALL FROM praxis_app; GRANT SELECT, INSERT, DELETE` (sem UPDATE, sem coluna extra).
- RLS ENABLE+FORCE. Policies: `sessao_manual_select_proprio`, `_insert_proprio`, `_delete_proprio` — todas comparando os dois `NULLIF(current_setting('app.current_*', true), '')`. DONO: `sessao_manual_dono_select`/`_dono_delete TO praxis_owner` gated por `app.limpeza_de_teste = '1'` (mesma flag unificada — NUNCA 'on').
- `CREATE TRIGGER sessao_manual_excluido_barreira BEFORE INSERT ... EXECUTE FUNCTION paciente_excluido_barreira_insert();` (copiar a lista de triggers existentes dessa função).
- `ALTER TABLE "Psicologo" ADD COLUMN "retornoDias" ...` + CHECK. Verificar o `GRANT UPDATE` atual do `praxis_app` na tabela `Psicologo` (grep nas migrations de auth/equipe) e incluir `retornoDias` na lista de colunas atualizáveis SEM ampliar nenhuma outra.

- [ ] **Step 1:** escrever `retornos-rls.e2e-spec.ts` (espera fail): leitura das duas sem contexto = 0 linhas; B não lê/insere/apaga linha do paciente de A (policy/FK/404-equivalente em nível SQL); dono sem flag não apaga, com flag '1' apaga; inserção em paciente com `excluidoEm` preenchido falha (criar via owner+flag como no e2e de passaporte); CHECK do `retornoDias` recusa 6 e 366; `pg_class.relforcerowsecurity = 't'` na tabela nova.
- [ ] **Step 2:** `npx jest --config ./test/jest-e2e.json retornos-rls` → FAIL.
- [ ] **Step 3:** schema + migration; `npx prisma generate`; `migrate deploy`.
- [ ] **Step 4:** e2e → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(retornos): tabela de sessoes manuais e prazo de retorno com RLS`.

## Task 2: Registro manual — criar/apagar sessão + ajuste do prazo

**Files:**
- Create: `backend/src/retornos/retornos.module.ts`, `retornos.service.ts`, `retornos.controller.ts`, `sessoes-manuais.controller.ts` (ou uma controller com dois prefixes — a que couber melhor espelhando `passaporte`), `retornos.dto.ts`
- Modify: `backend/src/app.module.ts`; `backend/src/auditoria/auditoria.service.ts` (ações `REGISTROU_SESSAO_MANUAL`, `APAGOU_SESSAO_MANUAL`, `AJUSTOU_RETORNO_DIAS`; recurso `Retornos`)
- Test: `backend/src/retornos/retornos.service.spec.ts` (unit) + `backend/test/retornos.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1; `TenantPrismaService.runComoUsuario`; `AuditoriaService`; `relogio`.
- Produz (Task 3 consome):
  - `RetornosService.registrarSessao(user, pacienteId, realizadaEm: Date): Promise<{ id, realizadaEm }>` — exigirPaciente (404 `Paciente nao encontrado`), valida `<= hoje` e `>= hoje - 2 anos` (via `relogio`), INSERT com `id = randomUUID()`, audit.
  - `RetornosService.apagarSessao(user, pacienteId, id): Promise<void>` — DELETE condicional pelo dono+pacienteId; 0 linhas = 404 `Sessao manual nao encontrada` idêntico alheio/inexistente; audit.
  - `RetornosService.ajustarPrazo(user, retornoDias: number): Promise<{ retornoDias }>` — UPDATE da própria linha do psicólogo (`WHERE id = user.psicologoId`); DTO `@IsInt @Min(7) @Max(365)`; audit.
  - Rotas: `POST /pacientes/:pacienteId/sessoes-manuais` (201), `DELETE /pacientes/:pacienteId/sessoes-manuais/:id` (204), `PATCH /eu/retorno-dias` (200).

- [ ] **Step 1:** unit specs (fail) — payloads exatos de INSERT/DELETE/UPDATE, validações dos bordos de data (hoje+1 → 400; hoje exato ok; −2anos−1d → 400), audits com `recursoId` certo.
- [ ] **Step 2:** `npm test -- retornos` → FAIL.
- [ ] **Step 3:** implementar service/dto/controller/module + app.module + auditoria.
- [ ] **Step 4:** e2e (fail→pass): criar→201, some do 404; apagar→204 e some; criar no paciente de B → 404 idêntico ao inexistente; apagar id de colega → MESMO 404; senha provisória → 403; `PATCH` 366 → 400, 45 → 200 e reflete em GET /eu (se /eu expuser o campo — senão assert no banco); auditorias gravadas sem conteúdo.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(retornos): registro manual de sessao e ajuste do prazo de retorno`.

## Task 3: A lista — `GET /retornos-a-vencer`

**Files:**
- Modify: `backend/src/retornos/retornos.service.ts`, `retornos.controller.ts`
- Test: unit + e2e nos mesmos arquivos da Task 2

**Interfaces:**
- Produz: `RetornosService.listar(user): Promise<{ retornoDias: number; itens: Array<{ pacienteId, nome, ultimaSessaoEm: string|null, diasSemSessao: number|null, faltas30d: number, motivo: 'SEM_SESSAO'|'FALTAS'|'AMBOS', mensagemPronta }> }>` — UMA query SQL com CTEs (união `Compromisso REALIZADO` + `SessaoManual` → `ultima_sessao`; `FALTOU` com `inicio >= agora − 30d` → `faltas30d`) executada dentro de `runComoUsuario` (RLS filtra o psicólogo); nomes decifrados no serviço só dos itens selecionados (máx 200); `retornoDias` lido da linha do psicólogo.
- Mensagens (texto fixo, exatamente assim — spec §5): `SEM_SESSAO`/`AMBOS`: `Oi, {nome}! Faz {dias} dias desde a nossa última conversa. Se fizer sentido a gente retomar, é só me responder e a gente marca um horário.` / `FALTAS`: `Oi, {nome}! Notei que as duas últimas sessões não deram certo. Se ainda quiser retomar, me diga um horário que funciona para você.`

**Regras fixas (Review Focus 1 e 2):** entra `SEM_SESSAO` quando `ultima_sessao IS NOT NULL AND diasSemSessao > retornoDias`; entra `FALTAS` quando `faltas30d >= 2` (janela `>= agora − 30 dias`, bordos opostos por design). Motivo composto quando ambos. Ordenar: `diasSemSessao DESC NULLS LAST, faltas30d DESC`. `LIMIT 200`. Paciente anonimizado (`excluidoEm`) nunca na lista (WHERE explícito — testar).

- [ ] **Step 1:** unit + e2e (fail): bordos (exatamente `retornoDias` dias → fora; +1 dia → dentro; falta no 30º dia conta; 31º não); sem histórico fora mesmo com 900 dias; `AMBOS`; ADMIN não vê colega (lista vazia p/ ele se só colega tiver paciente, sem contagem); ordenação e teto; mensagem com nome/dias corretos e nenhum outro dado; lista vazia → `{ retornoDias, itens: [] }`.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar SQL + decifragem + montagem.
- [ ] **Step 4:** rodar → PASS.
- [ ] **Step 5:** gates + `graphify update .` + commit `feat(retornos): lista de retornos a vencer com mensagem pronta`.

## Task 4: LGPD, docs e fechamento (mutantes e merge ficam com o coordenador)

**Files:**
- Modify: `backend/src/pacientes/pacientes.service.ts` (exportação: `sessoesManuais: [{ realizadaEm }]` lido dentro do mesmo contexto; teto 2000 igual às outras listas), `backend/test/acesso-owner.ts` (deletar `SessaoManual` na ordem das FKs — antes de `Paciente`, junto com as filhas), `docs/PROMPT-TELAS.md` (bloco 81: status do back = FEITO, as 4 rotas com corpos/respostas/erros exatos, telas/estados do spec §10, "não mostrar"), `docs/FEATURES.md` (item 81 → `[x]` só com tudo verde), `docs/HANDOFF.md` (Branch de trabalho, Estado, Onde parou, 0.1-C riscando 81)
- Test: estender os e2es existentes de exportar/excluir (não criar suíte nova)

- [ ] **Step 1:** estender e2e de exportação (fail): JSON contém `sessoesManuais` com as datas; e2e de exclusão: linha sobrevive intata ao lado do tombstone (igual Compromisso) e POST novo é rejeitado (já coberto no T1 — reforçar aqui no fluxo real).
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar export + limpeza; rodar → PASS.
- [ ] **Step 4:** docs: PROMPT-TELAS/FEATURES/HANDOFF com o que foi VERIFICADO (rodado), nunca presumido.
- [ ] **Step 5:** gates completos back (unit + `npm run test:e2e` paralelo E serial + scan) e `graphify update .`; commits separados `feat(retornos): exportacao e limpeza de sessoes manuais na LGPD` e `docs(retornos): contrato no PROMPT-TELAS e estado no HANDOFF`.

## Tarefas finais do coordenador (não são de subagente dev)

Revisão da branch inteira com mutantes (remover FORCE RLS; inverter a janela das faltas 30→365; aceitar data futura; remover LIMIT 200; trocar a mensagem para incluir texto clínico imaginário → teste das mensagens deve cair), depois merge `--no-ff` na `develop`, testes lá, push, apagar a branch.
