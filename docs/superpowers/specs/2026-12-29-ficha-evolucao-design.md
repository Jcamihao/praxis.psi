# praxis.psi — Ficha de Evolução (item 82)

**Data:** 2026-12-29
**Status:** aguardando revisão do dono do projeto
**Branch de trabalho:** `feat/ficha-evolucao` (de `develop`)

## 1. Contexto e objetivo

O psicólogo abre a ficha do paciente e quer, sem catar documento: o que aconteceu na última sessão, o que foi combinado com o paciente e o que está pendente do lado dele. O item 82 dá isso: um cartão "à vista" na ficha (resumo da última evolução + itens abertos) e a gestão desses itens. É o terceiro item da Fase 9.

A IA real está pausada (praxis.ia sem verba), então **não há resumo automático**: o resumo reaproveita a última EVOLUCAO aprovada (decisão do dono, abaixo).

## 2. Decisões do dono (2026-12-29, registradas)

1. **Resumo = reaproveitar a última EVOLUCAO `APROVADO`** — zero campo novo por sessão; corte de 600 caracteres com link para o documento inteiro.
2. **Uma tabela só** com `tipo` `COMBINADO|PENDENCIA` — uma lista na ficha com badge, uma rota de criar/resolver.
3. **Resolver = marcar `CONCLUIDO` e manter histórico** — nada é apagado pelo app; participa de exportação e anonimização.

## 3. Escopo

**Dentro:**
- Backend: tabela `Pendencia`, rotas de criar/concluir/listar, leitura `panorama` (resumo + itens abertos), LGPD (exportação + anonimização).
- Contrato de tela no bloco 82 de `docs/PROMPT-TELAS.md`.

**Fora (YAGNI):**
- Front (regra do dono: agente não faz front).
- Resumo automático por IA (pausada); reabrir item concluído (decisão abaixo); notificação de vencimento de `dataAlvo` (a tela mostra o atraso, ninguém avisa); combinado compartilhado entre psicólogos do mesmo paciente (padrão `psicologo_proprio vale).

## 4. Modelo de dados

### 4.1 `Pendencia` (nova)

| Coluna | Nota |
|---|---|
| `id` (uuid, gerado no app) | |
| `clinicaId`, `psicologoId`, `pacienteId` | FK composta ao `Paciente` com dono, `onDelete: Restrict`, padrão `docs/ACESSO.md` |
| `tipo` | CHECK `IN ('COMBINADO','PENDENCIA')` — COMBINADO = acordado com o paciente; PENDENCIA = tarefa do psicólogo |
| `textoCifrado` | conteúdo clínico → **cifrado por clínica** (HKDF congelado, AAD `Pendencia \| textoCifrado \| linha.id \| psicologoId`, mesmo padrão de `PassaporteResposta`) |
| `dataAlvo` | `TIMESTAMP(3)` NULL — "até" do combinado; data pura gravada em meia-noite UTC (mesma régua dia-UTC de Retornos) |
| `estado` | `ABERTO` (default) \| `CONCLUIDO` |
| `concluidoEm` | NULL enquanto aberto |
| `criadoEm` | default now |

- **Texto imutável após criação:** grants ao `praxis_app` só `UPDATE (estado, concluidoEm)` — o texto não tem como mudar por caminho nenhum do app. Erro de digitação se resolve criando outro item (o errado é concluído); nada se apaga.
- **Transição só um sentido:** trigger barra UPDATE que mude `estado` de valor diferente de `ABERTO → CONCLUIDO` (reabrir é decisão futura explícita, não um flag). Trigger confere também `concluidoEm` preenchido na transição.
- RLS ENABLE + FORCE; policies `pendencia_select/insert_proprio`, `pendencia_update_estado` (mesma dupla `NULLIF(current_setting(...))` dos irmãos) + owner `select/update` gated por `app.limpeza_de_teste = '1'` (nunca `'on'`). **Sem DELETE para o app** (nem de linha própria); limpeza só dono+flag.
- Trigger compartilhada `paciente_excluido_barreira_insert` (paciente anonimizado não ganha item novo).
- Índice `(clinicaId, psicologoId, pacienteId, estado, criadoEm)`.

### 4.2 Nenhum outro schema muda

`Documento` está intocado — o panorama só lê.

## 5. Rotas (módulo novo `ficha/`)

Autenticadas, `runComoUsuario`, 404 idêntico para paciente inexistente/alheio (mesmo corpo `Paciente nao encontrado` das rotas de pacientes), sem `@PermiteSenhaProvisoria`, sem rota pública. Tetos globais do app valem; sem throttler próprio.

- `GET /pacientes/:pacienteId/panorama` → `200 { ultimaEvolucao: { id, dataSessao, trecho, atualizadoEm } | null, pendenciasAbertas: [{ id, tipo, texto, dataAlvo, criadoEm }] }`
  - `ultimaEvolucao` = `Documento` `tipo='EVOLUCAO'`, `status='APROVADO'` mais recente do paciente (ordem: `dataSessao` desc, empate `atualizadoEm` desc); `trecho` = texto decifrado cortado em **600 caracteres no último limite de palavra** (sem cortar no meio da palavra; sem reticências — a tela decide como mostrar). Falha de decifragem = erro (fail-closed, nunca trecho parcial/errado).
  - `pendenciasAbertas` = `estado='ABERTO'` do psicólogo para o paciente, ordem: `dataAlvo` asc NULLS LAST, depois `criadoEm` asc; teto 50.
  - Texto das pendências decifrado no serviço (mesmo caminho de `PassaporteResposta`); sem auditoria (leitura simples, como a lista de passaportes da ficha).
- `POST /pacientes/:pacienteId/pendencias` corpo `{ tipo, texto, dataAlvo? }` → `201 { id, tipo, estado: 'ABERTO' }`
  - `texto`: 3–1000 caracteres, `trim` obrigatório (vazio após trim = 400); `dataAlvo` data pura `AAAA-MM-DD` com a mesma janela de Retornos (`hoje − 2 anos` a `hoje + 2 anos`, comparação por dia); 400 sem eco do texto.
  - Cifragem no app com AAD próprio; auditoria `CRIOU_PENDENCIA` na MESMA transação (só `recursoId`, nunca texto).
- `POST /pacientes/:pacienteId/pendencias/:id/concluir` → `200 { id, estado: 'CONCLUIDO', concluidoEm }`
  - UPDATE condicional `WHERE ... AND estado='ABERTO'`; 0 linhas → 404 `Pendencia nao encontrada` **idêntico** para inexistente, de colega e **já concluída** (sem oráculo "já estava concluída"). Auditoria `CONCLUIU_PENDENCIA`.
- `GET /pacientes/:pacienteId/pendencias?estado=ABERTAS|CONCLUIDAS|TODAS` (default `ABERTAS`) → `200 [{ id, tipo, texto, dataAlvo, estado, concluidoEm, criadoEm }]`, abertas primeiro (mesma ordem do panorama), concluídas por `concluidoEm` desc; teto 100; sem auditoria.

## 6. Segurança e testes

Revisor forte obrigatório com mutantes (tabela nova cifrada + rota de escrita):

- **Unit:** validações (texto 2/3/1000/1001 chars; trim vazio → 400; `dataAlvo` invalida/futura>2anos/pura-com-hora → 400); payload exato de INSERT (id uuid, `textoCifrado` cifrado com o AAD certo, nunca o texto cru no payload); UPDATE condicional de concluir com `estado='ABERTO'` no WHERE; corte de 600 no limite de palavra (texto de 599 → inteiro; 601 → corta antes da última palavra completa ≤ 600); ordem e tetos; AAD-swap (decifrar linha A com AAD de B → lança).
- **E2E:** criar→panorama mostra→concluir→some das abertas e aparece em `?estado=CONCLUIDAS`; concluir de novo → 404 idêntico ao inexistente e ao de colega; colega não cria no paciente alheio (404 único); senha provisória → 403; `ultimaEvolucao` = a APROVADA mais recente por `dataSessao` (RASCUNHO nunca, EVOLUCAO mais nova rejeita a mais velha); sem evolução → `null`; `trecho` nunca explode palavra; log público e auditoria sem texto (varrer stdout/logs como no passaporte); paciente anonimizado rejeita POST (404) e panorama dele é irrecuperável pela rota (404).
- **Mutantes mínimos:** remover FORCE RLS; trocar coluna do AAD na leitura do trecho; permitir UPDATE em `textoCifrado` (grant) — o teste de imutabilidade cai; transição `CONCLUIDO → ABERTO` aceita — trigger cai; cortar 600 por byte sem limite de palavra; concluir sem `estado='ABERTO'` no WHERE (sobrescrever `concluidoEm`). Cada um derruba um teste.
- Deriva de migrations: `npx prisma migrate diff --from-empty` conferido contra as migrations aplicadas no final.

## 7. LGPD, retenção e limpeza

- `Pendencia` é **dado clínico cifrado**: entra na exportação do paciente (`pendencias` decifradas no JSON do item 26, mesmo regime fail-closed e teto do passaporte) e na **anonimização** (migração NOVA com função irmã no padrão `anonimizar_passaporte`: texto vira tombstone cifrado do mesmo tamanho-convenção, `estado`/datas preservados; nada editado em migração aplicada).
- Retenção: item concluído fica para sempre (histórico clínico), igual Documento.
- `apagarClinicas`: deletar `Pendencia` antes de `Paciente` (junto das filhas).
- `/seguranca` + `SEGURANCA-AFIRMACOES.md`: adicionar a afirmação verdadeira (pendências/combinados cifrados por clínica, decifrados na exportação, zerados na exclusão) e manter o teste de paridade verde.

## 8. Front (via PROMPT-TELAS, bloco 82)

Cartão na ficha do paciente: "Última sessão" (trecho + data + link "abrir evolução") e "Em aberto" (itens com badge COMBINADO/PENDÊNCIA, `dataAlvo` atrasada destacada, botão concluir, link "ver histórico"). Formulário de novo item com seletor de tipo. Estados obrigatórios: carregando, vazio (texto "registre evoluções e itens em aberto para vê-los aqui"), erro. Nada disso é feito pelo agente de código.

## 9. Critério de pronto

- Gates verdes: back `build`, `lint`, `format:check`, unit, e2e paralelo + serial, `scan:segredos`; paridade front `/seguranca` verde.
- Fluxo manual exercitado com backend real (`curl`: criar 2 tipos → panorama → concluir → exportar com `pendencias` decifradas → excluir paciente e conferir tombstone).
- Bloco 82 do `PROMPT-TELAS` com o contrato real; `docs/FEATURES.md` item 82 `[x]`; `docs/HANDOFF.md` atualizado (Branch de trabalho, Onde parou, 0.x riscando 82).
- `graphify update .` antes dos commits.
