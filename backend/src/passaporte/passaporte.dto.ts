import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// Formulario fixo do passaporte. Notas inteiras 0..10 (obrigatorias); textos opcionais ate
// 2000 chars. A mensagem do 400 nunca ecoa o valor recebido (ValidationPipe padrao).
export class PassaporteResponderDto {
  @IsInt()
  @Min(0)
  @Max(10)
  comoEsta!: number;

  @IsInt()
  @Min(0)
  @Max(10)
  sono!: number;

  @IsInt()
  @Min(0)
  @Max(10)
  apetite!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  trazer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  semana?: string;
}
