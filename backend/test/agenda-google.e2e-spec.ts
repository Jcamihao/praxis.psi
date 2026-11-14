import { randomUUID } from 'node:crypto';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { TenantPrismaService } from '../src/prisma/tenant-prisma.service';
import {
  apagarClinicas,
  corpoClinica,
  criarAppSemLimite,
} from './criar-app-sem-limite';
import { CLIENTE_API } from './cliente-api';

const sufixo = randomUUID().slice(0, 8);
const email = `agenda-geral-${sufixo}@teste.local`;
const senha = 'senha-forte-123';
const inicio = '2027-01-01T10:00:00.000Z';
const fim = '2027-01-02T10:00:00.000Z';

let app: NestExpressApplication;
let token: string;
let clinicaId: string;
let psicologoId: string;
let pacienteId: string;

const http = () => request(app.getHttpServer());
const agenda = (auth = token) =>
  http().get('/compromissos').set('Authorization', `Bearer ${auth}`);

beforeAll(async () => {
  app = await criarAppSemLimite();
  const criado = await http()
    .post('/clinicas')
    .set(CLIENTE_API)
    .send(corpoClinica(email, { senha }))
    .expect(201);
  ({ clinicaId, psicologoId } = criado.body as {
    clinicaId: string;
    psicologoId: string;
  });
  const login = await http()
    .post('/auth/login')
    .set(CLIENTE_API)
    .send({ email, senha })
    .expect(200);
  token = (login.body as { token: string }).token;
  const paciente = await http()
    .post('/pacientes')
    .set('Authorization', `Bearer ${token}`)
    .send({ nome: 'Paciente de teste' })
    .expect(201);
  pacienteId = (paciente.body as { id: string }).id;
});

afterAll(async () => {
  if (clinicaId) await apagarClinicas(app, [clinicaId]);
  await app?.close();
});

describe('GET /compromissos', () => {
  it('exige autenticação e intervalo ISO obrigatório', async () => {
    await http().get('/compromissos').expect(401);
    await agenda().expect(400);
    await agenda().query({ inicio, fim: '2027-02-01' }).expect(400);
    await agenda().query({ inicio }).expect(400);
  });

  it('rejeita fim <= início e período acima de 31 dias', async () => {
    await agenda().query({ inicio, fim: inicio }).expect(400);
    await agenda()
      .query({ inicio, fim: '2027-02-01T10:00:00.001Z' })
      .expect(400);
  });

  it('lista até 500 sobreposições em ordem crescente e audita sem dados', async () => {
    const tenant = app.get(TenantPrismaService);
    const base = new Date(inicio);
    await tenant.runComoUsuario({ clinicaId, psicologoId }, (tx) =>
      tx.compromisso.createMany({
        data: Array.from({ length: 501 }, (_, i) => ({
          id: randomUUID(),
          clinicaId,
          psicologoId,
          pacienteId,
          inicio: new Date(base.getTime() + i * 1000),
          fim: new Date(base.getTime() + 60 * 60 * 1000 + i * 1000),
          modalidade: 'PRESENCIAL',
          atualizadoEm: new Date(base.getTime() + i * 1000),
        })),
      }),
    );

    const resposta = await agenda().query({ inicio, fim }).expect(200);
    expect(resposta.body).toHaveLength(500);
    const compromissos = resposta.body as unknown as Array<
      Record<string, unknown>
    >;
    expect(typeof compromissos[0].id).toBe('string');
    expect(compromissos[0]).toEqual({
      id: compromissos[0].id,
      pacienteId,
      inicio: base.toISOString(),
      fim: new Date(base.getTime() + 60 * 60 * 1000).toISOString(),
      modalidade: 'PRESENCIAL',
      estado: 'AGENDADO',
      sincronizacao: 'PENDENTE',
      meetUrl: null,
    });
    expect(Object.keys(compromissos[0]).sort()).toEqual(
      [
        'estado',
        'fim',
        'id',
        'inicio',
        'meetUrl',
        'modalidade',
        'pacienteId',
        'sincronizacao',
      ].sort(),
    );
    expect(JSON.stringify(compromissos)).not.toMatch(
      /nome|token|cifrado|googleEventId/i,
    );

    const trilha = await tenant.runComoUsuario(
      { clinicaId, psicologoId },
      (tx) =>
        tx.auditoria.findMany({
          where: { acao: 'LISTOU', recurso: 'Compromisso' },
          select: { acao: true, recurso: true, recursoId: true },
        }),
    );
    expect(trilha).toEqual([
      { acao: 'LISTOU', recurso: 'Compromisso', recursoId: null },
    ]);
  });
});
