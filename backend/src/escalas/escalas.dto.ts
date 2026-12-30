import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

// Instrumentos (spec 2): PHQ-9 (9 itens) e GAD-7 (7 itens). O service tem a mesma lista —
// esta so barra formato no pipe, com 400 proprio e sem eco.
export const INSTRUMENTOS_ESCALA = ['PHQ9', 'GAD7'] as const;

// GET ?instrumento= — 'TODOS' so existe na leitura (aplicacao de 'TODOS' nao existe no POST).
// Valor fora desses tres vira 400 com mensagem FIXA antes de qualquer query (sem eco).
export const FILTROS_ESCALA = [...INSTRUMENTOS_ESCALA, 'TODOS'] as const;
export type FiltroEscala = (typeof FILTROS_ESCALA)[number];

export class ListarEscalasQuery {
  @IsOptional()
  @IsIn(FILTROS_ESCALA, {
    message: 'instrumento deve ser PHQ9, GAD7 ou TODOS',
  })
  instrumento?: FiltroEscala;
}

// POST /pacientes/:pacienteId/escalas (spec 6). O corpo NUNCA traz clinicaId/psicologoId
// (vem do token) nem total/faixa (derivados, recalculados no service). Campo extra = 400
// (forbidNonWhitelisted global). O class-validator nunca ecoa os valores recebidos.
export class RegistrarEscalaDto {
  @IsIn(INSTRUMENTOS_ESCALA)
  instrumento!: (typeof INSTRUMENTOS_ESCALA)[number];

  // SO data pura AAAA-MM-DD (mesma regra de dataAlvo na Ficha): o @Matches nega data-hora
  // com 400 proprio; a janela [hoje-2anos, hoje] POR DIA e do service, com o relogio do app.
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'aplicadaEm deve ser AAAA-MM-DD',
  })
  aplicadaEm!: string;

  // Formato: lista de inteiros 0-3. Os tetos 7/9 dao 400 rapido para tamanho absurdo; o
  // comprimento EXATO por instrumento (9 ou 7) e do service, que conhece o instrumento.
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(9)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(3, { each: true })
  respostas!: number[];
}
