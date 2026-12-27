-- Passaporte do Paciente entra na anonimizacao (item 80, LGPD). A exclusao do paciente (funcao
-- anonimizar_paciente, migration 20261110120000) ganha uma irma, `anonimizar_passaporte`, chamada
-- na MESMA transacao logo depois dela: troca as cinco colunas cifradas de cada PassaporteResposta
-- por tombstones calculados no app (mesmo criterio do Documento) e cancela o convite PENDENTE
-- (mesmo criterio do ConviteConsentimento). O conteudo nunca decifrado deixa de existir; a linha
-- fica (append-only), com as datas intactas.
-- Data da pasta: depois de 20261226120000_passaporte_flag_unifica de proposito. Aquela migration
-- recria passaporte_resposta_barreira; esta precisa ser recriada DEPOIS dela na ordem de replay
-- (ou ela apagaria a excecao de anonimizacao), por isso nao usa o nome 20261224130000 do plano.

-- 1) PassaporteResposta: o barreira continua barrando UPDATE para todos, com UMA excecao nova no
--    ramo de UPDATE: o dono da tabela com a flag `app.anonimizando`, trocando SO as cinco colunas
--    cifradas (mesma checagem coluna a coluna do documento_imutavel no anonimizando). Corpo = o de
--    20261226120000 (flag de limpeza unificada em '1'), mais a excecao.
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

  IF current_setting('app.anonimizando', true) = '1'
     AND current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
     AND (to_jsonb(NEW) - 'comoEstaCifrado' - 'sonoCifrado' - 'apetiteCifrado' - 'trazerCifrado' - 'semanaCifrado')
       = (to_jsonb(OLD) - 'comoEstaCifrado' - 'sonoCifrado' - 'apetiteCifrado' - 'trazerCifrado' - 'semanaCifrado') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PassaporteResposta e imutavel (UPDATE barrado)' USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- 2) A funcao irma. SECURITY DEFINER (roda como praxis_owner, dono das tabelas, sob RLS FORCE) com
--    search_path fixo; praxis_app so tem EXECUTE nela. p_passaportes:
--    {id: {comoEstaCifrado, sonoCifrado, apetiteCifrado, trazerCifrado, semanaCifrado}} de TODA
--    resposta do paciente. Id faltando = erro (nada muda). So roda sobre paciente ja anonimizado
--    na MESMA transacao (`excluidoEm` preenchido por anonimizar_paciente sem COMMIT no meio):
--    paciente vivo ou contexto errado sai com o MESMO no_data_found do inexistente.
CREATE FUNCTION anonimizar_passaporte(p_paciente text, p_passaportes jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_clinica text := NULLIF(current_setting('app.current_clinica_id', true), '');
  v_psicologo text := NULLIF(current_setting('app.current_psicologo_id', true), '');
  v_agora timestamptz := now();
  v_resp record;
  v_cifra text;
  v_sono text;
  v_apetite text;
  v_trazer text;
  v_semana text;
BEGIN
  IF v_clinica IS NULL OR v_psicologo IS NULL OR p_paciente IS NULL THEN
    RAISE EXCEPTION 'Paciente nao encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM 1 FROM "Paciente"
    WHERE "id" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
      AND "excluidoEm" IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paciente nao encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  -- Liga a flag so por dentro da funcao; desliga no fim (a transacao do app segue sem ela).
  PERFORM set_config('app.anonimizando', '1', true);

  FOR v_resp IN
    SELECT "id" FROM "PassaporteResposta"
    WHERE "pacienteId" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
    FOR UPDATE
  LOOP
    IF jsonb_typeof(p_passaportes -> v_resp."id") IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Tombstone de resposta ausente' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    v_cifra := p_passaportes -> v_resp."id" ->> 'comoEstaCifrado';
    v_sono := p_passaportes -> v_resp."id" ->> 'sonoCifrado';
    v_apetite := p_passaportes -> v_resp."id" ->> 'apetiteCifrado';
    v_trazer := p_passaportes -> v_resp."id" ->> 'trazerCifrado';
    v_semana := p_passaportes -> v_resp."id" ->> 'semanaCifrado';
    -- Objeto incompleto = o MESMO 409 do id faltando (nunca escreve NULL em coluna cifrada).
    IF v_cifra IS NULL OR v_sono IS NULL OR v_apetite IS NULL OR v_trazer IS NULL OR v_semana IS NULL THEN
      RAISE EXCEPTION 'Tombstone de resposta incompleto' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    UPDATE "PassaporteResposta" SET
      "comoEstaCifrado" = v_cifra,
      "sonoCifrado" = v_sono,
      "apetiteCifrado" = v_apetite,
      "trazerCifrado" = v_trazer,
      "semanaCifrado" = v_semana
    WHERE "id" = v_resp."id";
  END LOOP;

  -- Convite ainda PENDENTE deixa de valer (estado final CANCELADO, com usadoEm), igual ao
  -- ConviteConsentimento na anonimizacao.
  UPDATE "PassaporteConvite" SET "estado" = 'CANCELADO', "usadoEm" = v_agora
    WHERE "pacienteId" = p_paciente AND "clinicaId" = v_clinica AND "psicologoId" = v_psicologo
      AND "estado" = 'PENDENTE';

  PERFORM set_config('app.anonimizando', '', true);
END;
$$;

COMMENT ON FUNCTION anonimizar_passaporte(text, jsonb) IS
  'Passaporte do Paciente na anonimizacao (LGPD, item 80): tombstones nas respostas + cancela convite pendente. Chamar na mesma transacao de anonimizar_paciente.';

REVOKE ALL ON FUNCTION anonimizar_passaporte(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anonimizar_passaporte(text, jsonb) TO praxis_app;
