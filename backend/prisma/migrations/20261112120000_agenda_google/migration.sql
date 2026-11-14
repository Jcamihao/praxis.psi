-- Item 71: agenda pessoal do psicologo. Apenas espelho de eventos criados pelo Praxis.psi.
CREATE TABLE "IntegracaoGoogle" (
  "id" TEXT NOT NULL,
  "clinicaId" TEXT NOT NULL,
  "psicologoId" TEXT NOT NULL,
  "tipoConta" TEXT NOT NULL,
  "refreshTokenCifrado" TEXT NOT NULL,
  "conectadoEm" TIMESTAMP(3) NOT NULL,
  "revogadoEm" TIMESTAMP(3),
  CONSTRAINT "IntegracaoGoogle_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegracaoGoogle_tipoConta_check" CHECK ("tipoConta" IN ('PESSOAL', 'CONSULTORIO'))
);
CREATE UNIQUE INDEX "IntegracaoGoogle_id_psicologoId_clinicaId_key" ON "IntegracaoGoogle"("id", "psicologoId", "clinicaId");
CREATE UNIQUE INDEX "IntegracaoGoogle_uma_ativa_por_psicologo" ON "IntegracaoGoogle"("psicologoId") WHERE "revogadoEm" IS NULL;
CREATE INDEX "IntegracaoGoogle_clinicaId_psicologoId_idx" ON "IntegracaoGoogle"("clinicaId", "psicologoId");
ALTER TABLE "IntegracaoGoogle" ADD CONSTRAINT "IntegracaoGoogle_psicologoId_clinicaId_fkey" FOREIGN KEY ("psicologoId", "clinicaId") REFERENCES "Psicologo"("id", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;
REVOKE ALL ON "IntegracaoGoogle" FROM praxis_app;
GRANT SELECT, INSERT ON "IntegracaoGoogle" TO praxis_app;
GRANT UPDATE ("revogadoEm") ON "IntegracaoGoogle" TO praxis_app;
ALTER TABLE "IntegracaoGoogle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IntegracaoGoogle" FORCE ROW LEVEL SECURITY;
CREATE POLICY google_select_proprio ON "IntegracaoGoogle" FOR SELECT USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY google_insert_proprio ON "IntegracaoGoogle" FOR INSERT WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "revogadoEm" IS NULL);
CREATE POLICY google_revogar_proprio ON "IntegracaoGoogle" FOR UPDATE USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "revogadoEm" IS NULL) WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "revogadoEm" IS NOT NULL);
CREATE POLICY google_dono_select ON "IntegracaoGoogle" FOR SELECT TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY google_dono_update ON "IntegracaoGoogle" FOR UPDATE TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY google_dono_delete ON "IntegracaoGoogle" FOR DELETE TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));

CREATE TABLE "Compromisso" (
  "id" TEXT NOT NULL,
  "clinicaId" TEXT NOT NULL,
  "psicologoId" TEXT NOT NULL,
  "pacienteId" TEXT NOT NULL,
  "integracaoId" TEXT,
  "inicio" TIMESTAMP(3) NOT NULL,
  "fim" TIMESTAMP(3) NOT NULL,
  "modalidade" TEXT NOT NULL,
  "estado" TEXT NOT NULL DEFAULT 'AGENDADO',
  "googleEventId" TEXT,
  "meetUrlCifrada" TEXT,
  "sincronizacao" TEXT NOT NULL DEFAULT 'PENDENTE',
  "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "atualizadoEm" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Compromisso_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Compromisso_periodo_check" CHECK ("fim" > "inicio"),
  CONSTRAINT "Compromisso_modalidade_check" CHECK ("modalidade" IN ('PRESENCIAL', 'REMOTA')),
  CONSTRAINT "Compromisso_estado_check" CHECK ("estado" IN ('AGENDADO', 'CANCELADO', 'REALIZADO', 'FALTOU')),
  CONSTRAINT "Compromisso_sincronizacao_check" CHECK ("sincronizacao" IN ('PENDENTE', 'SINCRONIZADO', 'FALHOU')),
  CONSTRAINT "Compromisso_meet_remoto_check" CHECK ("meetUrlCifrada" IS NULL OR "modalidade" = 'REMOTA')
);
CREATE UNIQUE INDEX "Compromisso_id_psicologoId_clinicaId_key" ON "Compromisso"("id", "psicologoId", "clinicaId");
CREATE INDEX "Compromisso_clinicaId_psicologoId_inicio_idx" ON "Compromisso"("clinicaId", "psicologoId", "inicio");
CREATE INDEX "Compromisso_clinicaId_psicologoId_pacienteId_inicio_idx" ON "Compromisso"("clinicaId", "psicologoId", "pacienteId", "inicio");
ALTER TABLE "Compromisso" ADD CONSTRAINT "Compromisso_psicologoId_clinicaId_fkey" FOREIGN KEY ("psicologoId", "clinicaId") REFERENCES "Psicologo"("id", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Compromisso" ADD CONSTRAINT "Compromisso_pacienteId_psicologoId_clinicaId_fkey" FOREIGN KEY ("pacienteId", "psicologoId", "clinicaId") REFERENCES "Paciente"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Compromisso" ADD CONSTRAINT "Compromisso_integracaoId_psicologoId_clinicaId_fkey" FOREIGN KEY ("integracaoId", "psicologoId", "clinicaId") REFERENCES "IntegracaoGoogle"("id", "psicologoId", "clinicaId") ON DELETE RESTRICT ON UPDATE CASCADE;
REVOKE ALL ON "Compromisso" FROM praxis_app;
GRANT SELECT, INSERT ON "Compromisso" TO praxis_app;
GRANT UPDATE ("inicio", "fim", "modalidade", "estado", "googleEventId", "meetUrlCifrada", "sincronizacao", "atualizadoEm") ON "Compromisso" TO praxis_app;
ALTER TABLE "Compromisso" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Compromisso" FORCE ROW LEVEL SECURITY;
CREATE POLICY compromisso_select_proprio ON "Compromisso" FOR SELECT USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY compromisso_insert_proprio ON "Compromisso" FOR INSERT WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '') AND "estado" = 'AGENDADO' AND "sincronizacao" = 'PENDENTE');
CREATE POLICY compromisso_update_proprio ON "Compromisso" FOR UPDATE USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), '')) WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "psicologoId" = NULLIF(current_setting('app.current_psicologo_id', true), ''));
CREATE POLICY compromisso_dono_select ON "Compromisso" FOR SELECT TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY compromisso_dono_update ON "Compromisso" FOR UPDATE TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY compromisso_dono_delete ON "Compromisso" FOR DELETE TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE FUNCTION compromisso_barreira() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."clinicaId" IS DISTINCT FROM OLD."clinicaId"
     OR NEW."psicologoId" IS DISTINCT FROM OLD."psicologoId" OR NEW."pacienteId" IS DISTINCT FROM OLD."pacienteId"
     OR NEW."integracaoId" IS DISTINCT FROM OLD."integracaoId" OR NEW."criadoEm" IS DISTINCT FROM OLD."criadoEm" THEN
    RAISE EXCEPTION 'Compromisso: identidade imutavel' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD."estado" <> 'AGENDADO' AND NEW."estado" IS DISTINCT FROM OLD."estado" THEN
    RAISE EXCEPTION 'Compromisso: estado final imutavel' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER compromisso_barreira BEFORE UPDATE ON "Compromisso" FOR EACH ROW EXECUTE FUNCTION compromisso_barreira();
