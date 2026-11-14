import { validate } from 'class-validator';
import { AgendaGeralQueryDto } from './agenda-google.dto';

const dto = (inicio?: string, fim?: string) =>
  Object.assign(new AgendaGeralQueryDto(), { inicio, fim });

describe('AgendaGeralQueryDto', () => {
  it('aceita intervalo ISO com fuso de até 31 dias', async () => {
    expect(
      await validate(dto('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z')),
    ).toHaveLength(0);
  });

  it.each([
    [undefined, '2027-01-02T00:00:00Z'],
    ['2027-01-01', '2027-01-02'],
    ['2027-02-02T00:00:00Z', '2027-02-01T00:00:00Z'],
    ['2027-01-01T00:00:00Z', '2027-02-01T00:00:00.001Z'],
    ['2027-02-30T00:00:00Z', '2027-03-01T00:00:00Z'],
  ])('rejeita inicio/fim inválidos (%s, %s)', async (inicio, fim) => {
    expect(await validate(dto(inicio, fim))).not.toHaveLength(0);
  });
});
