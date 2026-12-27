import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import {
  CONVITE_CONFIG,
  type ConviteConfig,
} from '../convite-consentimento/convite.config';
import { gerarToken, hashToken } from '../convite-consentimento/convite.token';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';

type Dono = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

const NAO_ENCONTRADO = 'Paciente nao encontrado';
const PASSAPORTE_NAO_ENCONTRADO = 'Passaporte nao encontrado';
const PRAZO_MS = 7 * 24 * 3600 * 1000;
const CONVITE_MUDOU = 'O convite mudou enquanto voce enviava. Tente de novo.';
const LISTA_MAX = 20;

// Rotas do PSICOLOGO (autenticado, runComoUsuario, auditoria na mesma transacao). O token existe
// so em memoria: sai uma vez na resposta do POST e nunca e gravado, logado nem auditado.
@Injectable()
export class PassaporteService {
  private readonly logger = new Logger(PassaporteService.name);

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(CONVITE_CONFIG) private readonly config: ConviteConfig,
    private readonly criptografia: CriptografiaService,
  ) {}

  async criar(user: UsuarioAutenticado, pacienteId: string) {
    const token = gerarToken();
    const agora = relogio.agora();
    try {
      return await this.tenant.runComoUsuario(user, async (tx) => {
        await this.exigirPaciente(tx, user, pacienteId);
        // Passaporte novo substitui o PENDENTE anterior (o indice unico parcial conta todo
        // PENDENTE). O UPDATE e condicional: se o paciente respondeu agora, ele nao pega.
        const pendente = await tx.passaporteConvite.findFirst({
          where: { ...this.dono(user), pacienteId, estado: 'PENDENTE' },
          select: { id: true },
        });
        if (pendente) {
          const r = await tx.passaporteConvite.updateMany({
            where: { ...this.dono(user), id: pendente.id, estado: 'PENDENTE' },
            data: { estado: 'CANCELADO', usadoEm: agora },
          });
          if (r.count !== 1) throw new ConflictException(CONVITE_MUDOU);
          await this.auditoria.registrar(
            tx,
            user,
            'CANCELOU_PASSAPORTE',
            'Passaporte',
            pendente.id,
          );
        }
        const convite = await tx.passaporteConvite.create({
          data: {
            ...this.dono(user),
            pacienteId,
            tokenHash: hashToken(token),
            expiraEm: new Date(agora.getTime() + PRAZO_MS),
          },
          select: { id: true, expiraEm: true },
        });
        await this.auditoria.registrar(
          tx,
          user,
          'ENVIOU_PASSAPORTE',
          'Passaporte',
          convite.id,
        );
        return {
          id: convite.id,
          link: `${this.config.appUrl}/passaporte/${token}`,
          expiraEm: convite.expiraEm.toISOString(),
        };
      });
    } catch (e) {
      // Dois "Enviar passaporte" ao mesmo tempo: o indice unico parcial barra o 2o.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException(CONVITE_MUDOU);
      }
      throw e;
    }
  }

  async cancelar(user: UsuarioAutenticado, pacienteId: string, id: string) {
    const agora = relogio.agora();
    return this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      const r = await tx.passaporteConvite.updateMany({
        where: { ...this.dono(user), id, pacienteId, estado: 'PENDENTE' },
        data: { estado: 'CANCELADO', usadoEm: agora },
      });
      // 0 linhas = inexistente, alheio ou ja fora de PENDENTE: mesmo 404, sem oraculo.
      if (r.count !== 1) throw new NotFoundException(PASSAPORTE_NAO_ENCONTRADO);
      await this.auditoria.registrar(
        tx,
        user,
        'CANCELOU_PASSAPORTE',
        'Passaporte',
        id,
      );
      return { id, estado: 'CANCELADO' as const };
    });
  }

  // Ficha do psicologo: respostas ja entregues, decifradas linha a linha, mais recentes primeiro
  // (teto de LISTA_MAX). O AAD e o do gravador publico (PassaporteResposta|coluna|id|psicologoId):
  // linha ou coluna trocada nao decifra e o erro fecha o pedido (fail closed). Nenhuma coluna
  // *Cifrado sai daqui. Leitura: sem auditoria, como os outros GETs de ficha.
  async listar(user: UsuarioAutenticado, pacienteId: string) {
    const linhas = await this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      return tx.passaporteResposta.findMany({
        where: {
          ...this.dono(user),
          pacienteId,
          convite: { estado: 'USADO' },
        },
        orderBy: { respondidoEm: 'desc' },
        take: LISTA_MAX,
        select: {
          id: true,
          respondidoEm: true,
          comoEstaCifrado: true,
          sonoCifrado: true,
          apetiteCifrado: true,
          trazerCifrado: true,
          semanaCifrado: true,
        },
      });
    });
    return linhas.map((l) => {
      // Linha ou coluna trocada nao decifra: registra so o id da resposta e a clinica (nunca o
      // conteudo) e rethrowsa — o erro fecha a lista igual (fail closed).
      const dec = (coluna: string, envelope: string) => {
        try {
          return this.criptografia.decifrar(
            user.clinicaId,
            envelope,
            aadDe('PassaporteResposta', coluna, l.id, user.psicologoId),
          );
        } catch (e) {
          this.logger.warn(
            `falha ao decifrar resposta ${l.id} da clinica ${user.clinicaId}: ${(e as Error).name}`,
          );
          throw e;
        }
      };
      return {
        id: l.id,
        respondidoEm: l.respondidoEm.toISOString(),
        comoEsta: Number(dec('comoEstaCifrado', l.comoEstaCifrado)),
        sono: Number(dec('sonoCifrado', l.sonoCifrado)),
        apetite: Number(dec('apetiteCifrado', l.apetiteCifrado)),
        trazer: dec('trazerCifrado', l.trazerCifrado),
        semana: dec('semanaCifrado', l.semanaCifrado),
      };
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
