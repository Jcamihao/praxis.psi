import { Type } from 'class-transformer';
import { IsInt, IsISO8601, Matches, Max, Min } from 'class-validator';

// Data da sessao: SO data pura AAAA-MM-DD (a sessao e um dia, nao um instante; a faixa
// "ate hoje, ate 2 anos atras" e do service, que usa o relogio do app). class-validator 0.15
// nao tem opcao "date-only" no @IsISO8601, entao o @Matches nega data-hora com 400 proprio.
export class RegistrarSessaoDto {
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'realizadaEm deve ser AAAA-MM-DD',
  })
  realizadaEm!: string;
}

// Prazo de retorno em dias. Mesmos limites do CHECK do banco (7-365): o 400 responde antes.
export class AjustarRetornoDiasDto {
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(365)
  retornoDias!: number;
}
