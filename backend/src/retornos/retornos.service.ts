import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { relogio } from '../comum/relogio';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';

type Dono = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

const NAO_ENCONTRADO = 'Paciente nao encontrado';
const SESSAO_NAO_ENCONTRADA = 'Sessao manual nao encontrada';
const PSICOLOGO_NAO_ENCONTRADO = 'Psicologo nao encontrado';
const DATA_INVALIDA = 'Data invalida';

// Data no dia UTC (meia-noite): sessao manual e dia, nao instante. Comparar instantes rejeitaria
// "hoje - 2 anos" em data pura (que chega em meia-noite) contra o relogio com hora do dia.
const diaDe = (d: Date) =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

// Escrita do PSICOLOGO (autenticado, runComoUsuario, auditoria na mesma transacao). Sessao manual
// e dado administrativo (so datas, nada clinico): o proprio psicologo cria e apaga, nunca edita
// (refaz). O prazo de retorno e um numero da propria linha do psicologo.
@Injectable()
export class RetornosService {
  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async registrarSessao(
    user: UsuarioAutenticado,
    pacienteId: string,
    realizadaEm: Date,
  ) {
    const agora = relogio.agora();
    // A faixa e POR DIA (UTC): rejeita dia > hoje ou dia < hoje - 2 anos. O 400 nao ecoa a data
    // recebida e nem chega ao banco.
    const realizadaEmDia = diaDe(realizadaEm);
    const doisAnosAtras = Date.UTC(
      agora.getUTCFullYear() - 2,
      agora.getUTCMonth(),
      agora.getUTCDate(),
    );
    if (realizadaEmDia > diaDe(agora) || realizadaEmDia < doisAnosAtras) {
      throw new BadRequestException(DATA_INVALIDA);
    }
    const realizada = new Date(realizadaEmDia); // meia-noite UTC: o dia, nao o instante.
    const id = randomUUID(); // SessaoManual.id nao tem default: o app gera.
    return this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      const criada = await tx.sessaoManual.create({
        data: { id, ...this.dono(user), pacienteId, realizadaEm: realizada },
        select: { id: true, realizadaEm: true },
      });
      await this.auditoria.registrar(
        tx,
        user,
        'REGISTROU_SESSAO_MANUAL',
        'Retornos',
        criada.id,
      );
      return { id: criada.id, realizadaEm: criada.realizadaEm.toISOString() };
    });
  }

  async apagarSessao(
    user: UsuarioAutenticado,
    pacienteId: string,
    id: string,
  ): Promise<void> {
    await this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      // DELETE condicional pelo dono E paciente: 0 linhas (inexistente, alheia ou de outro
      // paciente) e o MESMO 404, sem oraculo.
      const r = await tx.sessaoManual.deleteMany({
        where: { ...this.dono(user), id, pacienteId },
      });
      if (r.count !== 1) throw new NotFoundException(SESSAO_NAO_ENCONTRADA);
      await this.auditoria.registrar(
        tx,
        user,
        'APAGOU_SESSAO_MANUAL',
        'Retornos',
        id,
      );
    });
  }

  async ajustarPrazo(user: UsuarioAutenticado, retornoDias: number) {
    return this.tenant.runComoUsuario(user, async (tx) => {
      // So a propria linha (o RLS e o trigger psicologo_update_proprio fecham o resto; o where
      // e a defesa em profundidade). Limites 7-365: o DTO barra antes e o CHECK no banco garante.
      const r = await tx.psicologo.updateMany({
        where: { id: user.psicologoId, clinicaId: user.clinicaId },
        data: { retornoDias },
      });
      if (r.count !== 1) throw new NotFoundException(PSICOLOGO_NAO_ENCONTRADO);
      await this.auditoria.registrar(
        tx,
        user,
        'AJUSTOU_RETORNO_DIAS',
        'Retornos',
        user.psicologoId,
      );
      return { retornoDias };
    });
  }

  private dono(user: Dono) {
    return { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
  }

  private async exigirPaciente(
    tx: Prisma.TransactionClient,
    user: Dono,
    pacienteId: string,
  ) {
    const p = await tx.paciente.findFirst({
      where: { id: pacienteId, ...this.dono(user), excluidoEm: null },
      select: { id: true },
    });
    if (!p) throw new NotFoundException(NAO_ENCONTRADO);
  }
}
