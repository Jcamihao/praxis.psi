-- Mensageria M1: outbox de e-mail transacional. Conteudo cifrado no app (o banco so ve 'v1.*').
CREATE TABLE "MensagemEmail" (
  "id" TEXT NOT NULL,
  "clinicaId" TEXT NOT NULL,
  "origem" TEXT NOT NULL,
  "referenciaId" TEXT,
  "diaChave" VARCHAR(10),
  "destinatarioCifrado" TEXT NOT NULL,
  "destinatarioMascara" TEXT NOT NULL,
  "assuntoCifrado" TEXT NOT NULL,
  "corpoCifrado" TEXT NOT NULL,
  "estado" TEXT NOT NULL DEFAULT 'FILA',
  "tentativas" INTEGER NOT NULL DEFAULT 0,
  "ultimoErro" TEXT,
  "enviadoEm" TIMESTAMP(3),
  "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "atualizadoEm" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MensagemEmail_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MensagemEmail_estado_check" CHECK ("estado" IN ('FILA', 'ENVIADA', 'FALHA')),
  CONSTRAINT "MensagemEmail_origem_check" CHECK ("origem" IN ('TESTE', 'RECUPERAR_SENHA', 'CONFIRMAR_EMAIL', 'CONVITE_EQUIPE', 'AVISO_LOGIN', 'CODIGO_ACESSO')),
  CONSTRAINT "MensagemEmail_tentativas_check" CHECK ("tentativas" >= 0)
);
CREATE UNIQUE INDEX "MensagemEmail_id_clinicaId_key" ON "MensagemEmail"("id", "clinicaId");
CREATE INDEX "MensagemEmail_clinicaId_estado_idx" ON "MensagemEmail"("clinicaId", "estado");
CREATE INDEX "MensagemEmail_clinicaId_criadoEm_idx" ON "MensagemEmail"("clinicaId", "criadoEm");
CREATE UNIQUE INDEX "MensagemEmail_dedupe_unico" ON "MensagemEmail"("clinicaId", "origem", "referenciaId", "diaChave") WHERE "referenciaId" IS NOT NULL AND "diaChave" IS NOT NULL;
ALTER TABLE "MensagemEmail" ADD CONSTRAINT "MensagemEmail_clinicaId_fkey" FOREIGN KEY ("clinicaId") REFERENCES "Clinica"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
REVOKE ALL ON "MensagemEmail" FROM PUBLIC;
REVOKE ALL ON "MensagemEmail" FROM praxis_app;
GRANT SELECT, INSERT ON "MensagemEmail" TO praxis_app;
GRANT UPDATE ("estado", "tentativas", "ultimoErro", "enviadoEm", "atualizadoEm") ON "MensagemEmail" TO praxis_app;
ALTER TABLE "MensagemEmail" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MensagemEmail" FORCE ROW LEVEL SECURITY;
CREATE POLICY mensagem_select_clinica ON "MensagemEmail" FOR SELECT TO praxis_app USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY mensagem_insert_clinica ON "MensagemEmail" FOR INSERT TO praxis_app WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '') AND "estado" = 'FILA' AND "tentativas" = 0);
CREATE POLICY mensagem_update_clinica ON "MensagemEmail" FOR UPDATE TO praxis_app USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), '')) WITH CHECK ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY mensagem_dono_select ON "MensagemEmail" FOR SELECT TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
CREATE POLICY mensagem_dono_delete ON "MensagemEmail" FOR DELETE TO praxis_owner USING ("clinicaId" = NULLIF(current_setting('app.current_clinica_id', true), ''));
