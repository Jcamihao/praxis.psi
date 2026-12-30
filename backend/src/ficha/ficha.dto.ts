import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Aparar } from '../comum/validacao';

// Tipo do item (spec 2): COMBINADO = acordado com o paciente; PENDENCIA = tarefa do psicologo.
export const TIPOS_PENDENCIA = ['COMBINADO', 'PENDENCIA'] as const;
export type TipoPendencia = (typeof TIPOS_PENDENCIA)[number];

// Filtro da lista da ficha (spec 5). Default ABERTAS decidido no controller.
export const FILTROS_PENDENCIA = ['ABERTAS', 'CONCLUIDAS', 'TODAS'] as const;
export type FiltroPendencia = (typeof FILTROS_PENDENCIA)[number];

// Conteudo clinico: o texto e aparado aqui (o servico cifra o valor ja aparado) e medido
// DEPOIS do trim — 3 a 1000 caracteres, vazio apos trim = 400. O 400 do class-validator nao
// ecoa o valor recebido (so a propriedade), nunca o texto aparece na resposta.
export class CriarPendenciaDto {
  @IsIn(TIPOS_PENDENCIA)
  tipo!: TipoPendencia;

  @Aparar()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  texto!: string;

  // "Ate" do combinado: SO data pura AAAA-MM-DD (mesma regra de Retornos — o @Matches nega
  // data-hora com 400 proprio; a janela +/- 2 anos POR DIA e do service, com o relogio do app).
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dataAlvo deve ser AAAA-MM-DD',
  })
  dataAlvo?: string;
}

// GET ?estado= — valor fora desses tres vira 400 antes de qualquer query.
export class ListarPendenciasQuery {
  @IsOptional()
  @IsIn(FILTROS_PENDENCIA)
  estado?: FiltroPendencia;
}
