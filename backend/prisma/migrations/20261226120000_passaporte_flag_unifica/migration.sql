-- Passaporte do Paciente (item 80): unifica o desvio de limpeza das suites no valor padrao do
-- resto do repo, `app.limpeza_de_teste = '1'`. A migration 20261224120000_passaporte ja foi
-- aplicada e usa 'on'; ela nao pode ser editada (checksum do Prisma), entao as duas referencias
-- sao recriadas aqui.
DROP POLICY passaporte_convite_dono_insert ON "PassaporteConvite";
CREATE POLICY passaporte_convite_dono_insert ON "PassaporteConvite" FOR INSERT TO praxis_owner
  WITH CHECK (current_setting('app.limpeza_de_teste', true) = '1');

CREATE OR REPLACE FUNCTION passaporte_resposta_barreira() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'PassaporteResposta e imutavel (TRUNCATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.limpeza_de_teste', true) = '1'
       AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'PassaporteResposta e imutavel (DELETE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RAISE EXCEPTION 'PassaporteResposta e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
END;
$$;
