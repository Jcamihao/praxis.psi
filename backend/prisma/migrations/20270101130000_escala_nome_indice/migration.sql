-- Renomeia o indice da serie de escalas para o nome explicito do schema (o mesmo que o Prisma espera).
-- Motivo: o nome automatico de 75 bytes foi truncado pelo Postgres para 63 na criacao
-- ("..._instrumento_ap"), o que deixava o `migrate diff` de fechamento para sempre com um RenameIndex.
-- A migration 20270101120000 ja esta aplicada, entao o conserto e uma migration NOVA (padrao 20261230120000).
ALTER INDEX "EscalaAplicacao_clinicaId_psicologoId_pacienteId_instrumento_ap"
  RENAME TO "EscalaAplicacao_clinicaId_psicologoId_pacienteId_instrument_idx";
