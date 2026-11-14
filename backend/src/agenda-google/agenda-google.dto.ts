import {
  IsIn,
  IsISO8601,
  Matches,
  ValidateBy,
  type ValidationArguments,
} from 'class-validator';

const FORMATO_DATA_HORA_ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAXIMO_INTERVALO_MS = 31 * 24 * 60 * 60 * 1000;

function intervaloAgendaValido(_: unknown, args?: ValidationArguments) {
  if (!args) return false;
  const query = args.object as { inicio?: string; fim?: string };
  const inicio = Date.parse(query.inicio ?? '');
  const fim = Date.parse(query.fim ?? '');
  return (
    Number.isFinite(inicio) &&
    Number.isFinite(fim) &&
    fim > inicio &&
    fim - inicio <= MAXIMO_INTERVALO_MS
  );
}

export class ConectarGoogleDto {
  @IsIn(['PESSOAL', 'CONSULTORIO'])
  tipoConta!: 'PESSOAL' | 'CONSULTORIO';
}

export class CriarCompromissoDto {
  @IsISO8601({ strict: true }) inicio!: string;
  @IsISO8601({ strict: true }) fim!: string;
  @IsIn(['PRESENCIAL', 'REMOTA']) modalidade!: 'PRESENCIAL' | 'REMOTA';
}

export class EditarCompromissoDto {
  @IsISO8601({ strict: true }) inicio!: string;
  @IsISO8601({ strict: true }) fim!: string;
  @IsIn(['PRESENCIAL', 'REMOTA']) modalidade!: 'PRESENCIAL' | 'REMOTA';
}

export class EstadoCompromissoDto {
  @IsIn(['REALIZADO', 'FALTOU']) estado!: 'REALIZADO' | 'FALTOU';
}

export class AgendaGeralQueryDto {
  @Matches(FORMATO_DATA_HORA_ISO)
  @IsISO8601({ strict: true, strictSeparator: true })
  inicio!: string;

  @Matches(FORMATO_DATA_HORA_ISO)
  @IsISO8601({ strict: true, strictSeparator: true })
  @ValidateBy({
    name: 'intervaloAgendaValido',
    validator: { validate: intervaloAgendaValido },
  })
  fim!: string;
}
