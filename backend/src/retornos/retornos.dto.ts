import { Type } from 'class-transformer';
import { IsInt, IsISO8601, Max, Min } from 'class-validator';

// Data da sessao: ISO 8601 (data pura ou data-hora). A faixa (ate hoje, ate 2 anos atras) e do
// service, que usa o relogio do app; o DTO so barra o formato.
export class RegistrarSessaoDto {
  @IsISO8601({ strict: true })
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
