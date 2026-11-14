-- Revisao do item 26: o trigger de Paciente passa a exigir, para preencher `excluidoEm`, tambem
-- que quem executa seja o DONO da tabela (como os triggers de Documento e GeracaoIa), e nao so a
-- flag `app.anonimizando`. Hoje o `notta_app` ja nao tem UPDATE nessa coluna; isto e a segunda
-- barreira: se alguem conceder o privilegio por engano, ligar a flag nao basta. A funcao
-- `anonimizar_paciente` roda como dono (SECURITY DEFINER), entao continua passando.
CREATE OR REPLACE FUNCTION paciente_excluido_barreira() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."excluidoEm" IS NOT NULL THEN
    IF NEW."excluidoEm" IS DISTINCT FROM OLD."excluidoEm" THEN
      RAISE EXCEPTION 'Paciente: excluidoEm e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NEW."excluidoEm" IS NOT NULL
        AND (current_setting('app.anonimizando', true) IS DISTINCT FROM '1'
             OR current_user IS DISTINCT FROM (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)) THEN
    RAISE EXCEPTION 'Paciente: exclusao so pela funcao anonimizar_paciente (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
