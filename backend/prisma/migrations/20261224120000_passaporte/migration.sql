-- Passaporte do Paciente (item 80): link de uso unico e com prazo. So o SHA-256 do token fica
-- no banco. Espelho de ConviteConsentimento (migration 20261107120000).
-- 1) PassaporteConvite: estado PENDENTE -> USADO | CANCELADO (final; trigger). O psicologo dono
--    ve, cria e cancela; o fluxo publico entra so pelo hash em `app.passaporte_hash`.
-- 2) PassaporteResposta: append-only, cinco colunas cifradas por clinica; nasce so no fluxo
--    publico, depois do convite virar USADO (policy restritiva).

-- CreateTable
CREATE TABLE "PassaporteConvite" (
    "id" TEXT NOT NULL,
    "clinicaId" TEXT NOT NULL,
    "psicologoId" TEXT NOT NULL,
    "pacienteId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDENTE',
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usadoEm" TIMESTAMP(3),

    CONSTRAINT "PassaporteConvite_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PassaporteConvite_estado_check" CHECK ("estado" IN ('PENDENTE', 'USADO', 'CANCELADO')),
    -- `usadoEm` = quando saiu de PENDENTE (USADO ou CANCELADO).
    CONSTRAINT "PassaporteConvite_usadoEm_check" CHECK (("estado" = 'PENDENTE') = ("usadoEm" IS NULL)),
    -- So hex de SHA-256: o token cru (base64url) nunca cabe nesta coluna.
    CONSTRAINT "PassaporteConvite_tokenHash_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$')
);

-- CreateIndex
CREATE UNIQUE INDEX "PassaporteConvite_tokenHash_key" ON "PassaporteConvite"("tokenHash");

-- CreateIndex (alvo da FK de PassaporteResposta.conviteId; inclui o dono)
CREATE UNIQUE INDEX "PassaporteConvite_id_pacienteId_psicologoId_clinicaId_key" ON "PassaporteConvite"("id", "pacienteId", "psicologoId", "clinicaId");

-- CreateIndex
CREATE INDEX "PassaporteConvite_clinicaId_psicologoId_pacienteId_criadoEm_idx" ON "PassaporteConvite"("clinicaId", "psicologoId", "pacienteId", "criadoEm");

-- No maximo 1 convite PENDENTE por paciente, decidido pelo banco (corrida entre dois "Enviar
-- passaporte"). Inclui o dono: sem ele, o erro de unique (que ignora RLS) seria oraculo de
-- existencia de convite de paciente alheio.
CREATE UNIQUE INDEX "PassaporteConvite_um_pendente_por_paciente" ON "PassaporteConvite"("pacienteId", "psicologoId") WHERE "estado" = 'PENDENTE';

-- AddForeignKey (inclui o dono: paciente alheio e inexistente dao o MESMO erro)
ALTER TABLE "PassaporteConvite" ADD CONSTRAINT "PassaporteConvite_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Privilegios: o praxis_app le, cria e so muda `estado` e `usadoEm`. Sem DELETE.
REVOKE ALL ON "PassaporteConvite" FROM praxis_app;
GRANT SELECT, INSERT ON "PassaporteConvite" TO praxis_app;
GRANT UPDATE ("estado", "usadoEm") ON "PassaporteConvite" TO praxis_app;

ALTER TABLE "PassaporteConvite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PassaporteConvite" FORCE ROW LEVEL SECURITY;

-- Psicologo (usuario logado): ve, cria e CANCELA so os proprios convites. Policies separadas
-- (nao `psicologo_proprio` FOR ALL) para o psicologo nao conseguir marcar USADO: quem marca
-- USADO e so o fluxo publico, pelo hash.
CREATE POLICY passaporte_convite_select_proprio ON "PassaporteConvite" FOR SELECT
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY passaporte_convite_insert_proprio ON "PassaporteConvite" FOR INSERT
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'PENDENTE');
CREATE POLICY passaporte_convite_cancelar_proprio ON "PassaporteConvite" FOR UPDATE
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'PENDENTE')
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'CANCELADO');

-- Fluxo publico (paciente, sem login): so a linha do hash em `app.passaporte_hash`. Sem a
-- variavel (ou vazia) a comparacao nao casa nunca: ZERO linhas. UPDATE so PENDENTE -> USADO.
CREATE POLICY passaporte_convite_por_token_select ON "PassaporteConvite" FOR SELECT
  USING ("tokenHash" = NULLIF(current_setting('app.passaporte_hash', true), ''));
CREATE POLICY passaporte_convite_por_token_update ON "PassaporteConvite" FOR UPDATE
  USING ("tokenHash" = NULLIF(current_setting('app.passaporte_hash', true), '') AND "estado" = 'PENDENTE')
  WITH CHECK ("tokenHash" = NULLIF(current_setting('app.passaporte_hash', true), '') AND "estado" = 'USADO');

-- Policies so do praxis_owner, so da clinica do contexto (mesmo molde das tabelas atuais): sem
-- elas o FORCE RLS faria UPDATE/DELETE do dono afetar 0 linhas e o trigger nunca dispararia.
-- INSERT do dono so para a limpeza/preparo de teste (ex.: linha ja vencida), com a flag.
CREATE POLICY passaporte_convite_dono_select ON "PassaporteConvite" FOR SELECT TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY passaporte_convite_dono_update ON "PassaporteConvite" FOR UPDATE TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY passaporte_convite_dono_delete ON "PassaporteConvite" FOR DELETE TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY passaporte_convite_dono_insert ON "PassaporteConvite" FOR INSERT TO praxis_owner
  WITH CHECK (current_setting('app.limpeza_de_teste', true) = 'on');

-- Trigger BEFORE UPDATE, vale para TODOS os papeis (o dono da tabela inclusive): identidade
-- imutavel; so PENDENTE -> USADO | CANCELADO; estado final nao muda; `usadoEm` obrigatorio ao
-- sair de PENDENTE.
CREATE FUNCTION passaporte_convite_barreira() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."clinicaId" IS DISTINCT FROM OLD."clinicaId"
     OR NEW."psicologoId" IS DISTINCT FROM OLD."psicologoId"
     OR NEW."pacienteId" IS DISTINCT FROM OLD."pacienteId"
     OR NEW."tokenHash" IS DISTINCT FROM OLD."tokenHash"
     OR NEW."expiraEm" IS DISTINCT FROM OLD."expiraEm"
     OR NEW."criadoEm" IS DISTINCT FROM OLD."criadoEm" THEN
    RAISE EXCEPTION 'PassaporteConvite: identidade e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF OLD."estado" <> 'PENDENTE' THEN
    RAISE EXCEPTION 'PassaporteConvite: estado final e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW."estado" NOT IN ('USADO', 'CANCELADO') THEN
    RAISE EXCEPTION 'PassaporteConvite: transicao de estado invalida (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW."usadoEm" IS NULL THEN
    RAISE EXCEPTION 'PassaporteConvite: usadoEm e obrigatorio ao sair de PENDENTE (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER passaporte_convite_barreira BEFORE UPDATE ON "PassaporteConvite"
  FOR EACH ROW EXECUTE FUNCTION passaporte_convite_barreira();

-- PassaporteResposta: filha de PassaporteConvite (FK composta de 4 colunas, incluindo o dono)
-- e de Paciente; sem DELETE para o app; o trigger barra UPDATE e DELETE ate para o dono.
CREATE TABLE "PassaporteResposta" (
    "id" TEXT NOT NULL,
    "clinicaId" TEXT NOT NULL,
    "psicologoId" TEXT NOT NULL,
    "pacienteId" TEXT NOT NULL,
    "conviteId" TEXT NOT NULL,
    "comoEstaCifrado" TEXT NOT NULL,
    "sonoCifrado" TEXT NOT NULL,
    "apetiteCifrado" TEXT NOT NULL,
    "trazerCifrado" TEXT NOT NULL,
    "semanaCifrado" TEXT NOT NULL,
    "respondidoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PassaporteResposta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: uma resposta por convite (inclui o dono, mesmo motivo do unique do convite).
CREATE UNIQUE INDEX "PassaporteResposta_conviteId_pacienteId_psicologoId_key" ON "PassaporteResposta"("conviteId", "pacienteId", "psicologoId");

-- CreateIndex (alvo de FKs futuras; inclui o dono)
CREATE UNIQUE INDEX "PassaporteResposta_id_pacienteId_psicologoId_clinicaId_key" ON "PassaporteResposta"("id", "pacienteId", "psicologoId", "clinicaId");

-- AddForeignKey
ALTER TABLE "PassaporteResposta" ADD CONSTRAINT "PassaporteResposta_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassaporteResposta" ADD CONSTRAINT "PassaporteResposta_conviteId_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("conviteId", "pacienteId", "psicologoId", "clinicaId") REFERENCES "PassaporteConvite"("id", "pacienteId", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Privilegios: so SELECT e INSERT (sem UPDATE, DELETE nem TRUNCATE).
REVOKE ALL ON "PassaporteResposta" FROM praxis_app;
GRANT SELECT, INSERT ON "PassaporteResposta" TO praxis_app;

ALTER TABLE "PassaporteResposta" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PassaporteResposta" FORCE ROW LEVEL SECURITY;

-- Psicologo dono: le so as proprias respostas. A ausencia de policy de INSERT propria e
-- combinada com a restritiva abaixo (o psicologo logado nunca tem `app.passaporte_hash`).
CREATE POLICY psicologo_proprio ON "PassaporteResposta"
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''))
  WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));

-- INSERT so no fluxo publico, depois do convite virar USADO (padrao consentimento_origem_paciente
-- do convite). RESTRICTIVE soma com E: sem o hash do convite USADO, ninguem insere.
CREATE POLICY passaporte_resposta_origem_paciente ON "PassaporteResposta" AS RESTRICTIVE FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM "PassaporteConvite" c
    WHERE c."id" = "conviteId"
      AND c."tokenHash" = NULLIF(current_setting('app.passaporte_hash', true), '')
      AND c."estado" = 'USADO'
  ));

-- Policies so do praxis_owner, so da clinica do contexto (mesmo padrao append-only).
CREATE POLICY passaporte_resposta_dono_select ON "PassaporteResposta" FOR SELECT TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY passaporte_resposta_dono_update ON "PassaporteResposta" FOR UPDATE TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY passaporte_resposta_dono_delete ON "PassaporteResposta" FOR DELETE TO praxis_owner
  USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));

-- Trigger (vale para TODOS os papeis, o dono da tabela inclusive). UPDATE: sempre barrado.
-- DELETE: barrado, com unico desvio o DONO da tabela com `app.limpeza_de_teste = 'on'` na
-- transacao (limpeza das suites, test/acesso-owner.ts). TRUNCATE: sempre barrado.
CREATE FUNCTION passaporte_resposta_barreira() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'PassaporteResposta e imutavel (TRUNCATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.limpeza_de_teste', true) = 'on'
       AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'PassaporteResposta e imutavel (DELETE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RAISE EXCEPTION 'PassaporteResposta e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER passaporte_resposta_barreira BEFORE UPDATE OR DELETE ON "PassaporteResposta"
  FOR EACH ROW EXECUTE FUNCTION passaporte_resposta_barreira();
CREATE TRIGGER passaporte_resposta_barreira_truncate BEFORE TRUNCATE ON "PassaporteResposta"
  FOR EACH STATEMENT EXECUTE FUNCTION passaporte_resposta_barreira();
