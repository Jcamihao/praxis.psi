import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import {
  GOOGLE_AGENDA_CLIENT,
  type EventoGoogle,
  type GoogleAgendaClient,
  type ResultadoEventoGoogle,
  type TipoContaGoogle,
} from './google-agenda.client';

type OAuthPendente = {
  user: UsuarioAutenticado;
  sessaoId: string;
  tokenVersao: number;
  tipoConta: TipoContaGoogle;
  verifier: string;
  expiraEm: number;
};
const NAO_ENCONTRADO = 'Compromisso nao encontrado';
const CONEXAO_NAO_ENCONTRADA = 'Conexao Google nao encontrada';
const ESTADO_TTL_MS = 5 * 60_000;

@Injectable()
export class AgendaGoogleService {
  private readonly logger = new Logger(AgendaGoogleService.name);
  private readonly pendentes = new Map<string, OAuthPendente>();

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly cripto: CriptografiaService,
    private readonly auditoria: AuditoriaService,
    @Inject(GOOGLE_AGENDA_CLIENT) private readonly google: GoogleAgendaClient,
  ) {}

  async iniciarOAuth(
    user: UsuarioAutenticado,
    sessaoId: string,
    tipoConta: TipoContaGoogle,
  ): Promise<string> {
    this.limparPendentes();
    const psicologo = await this.tenant.runComoUsuario(user, (tx) =>
      tx.psicologo.findFirst({
        where: { id: user.psicologoId, clinicaId: user.clinicaId, ativo: true },
        select: { tokenVersao: true },
      }),
    );
    if (!psicologo)
      throw new ServiceUnavailableException('Google indisponivel');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.pendentes.set(this.hashState(state), {
      user,
      sessaoId,
      tokenVersao: psicologo.tokenVersao,
      tipoConta,
      verifier,
      expiraEm: Date.now() + ESTADO_TTL_MS,
    });
    try {
      return this.google.urlAutorizacao(state, challenge);
    } catch {
      this.pendentes.delete(this.hashState(state));
      throw new ServiceUnavailableException('Google indisponivel');
    }
  }

  async callback(
    code: string | undefined,
    state: string | undefined,
    erro?: string,
  ): Promise<string> {
    const pendente = state
      ? this.pendentes.get(this.hashState(state))
      : undefined;
    if (state) this.pendentes.delete(this.hashState(state)); // uso unico, inclusive em falha
    const destino = this.destino();
    if (!pendente || pendente.expiraEm <= Date.now() || erro || !code)
      return `${destino}/agenda?google=erro`;
    try {
      // Rede antes/depois de transacao, nunca dentro de runComoUsuario.
      const refreshToken = await this.google.trocarCodigo(
        code,
        pendente.verifier,
      );
      const id = randomUUID();
      const refreshTokenCifrado = this.cripto.cifrar(
        pendente.user.clinicaId,
        refreshToken,
        aadDe(
          'IntegracaoGoogle',
          'refreshTokenCifrado',
          id,
          pendente.user.psicologoId,
        ),
      );
      await this.tenant.runComoUsuario(pendente.user, async (tx) => {
        // O callback e publico. Revalidar a conta e a sessao DEPOIS da troca do codigo,
        // na mesma transacao que grava a conexao, fecha desativacao/troca de senha/logout.
        const psicologo = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Psicologo"
          WHERE "id" = ${pendente.user.psicologoId}
            AND "clinicaId" = ${pendente.user.clinicaId}
            AND "ativo" = true AND "senhaProvisoria" = false
            AND "tokenVersao" = ${pendente.tokenVersao}
          FOR SHARE`;
        const sessao = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Sessao"
          WHERE "id" = ${pendente.sessaoId}
            AND "clinicaId" = ${pendente.user.clinicaId}
            AND "psicologoId" = ${pendente.user.psicologoId}
            AND "revogadaEm" IS NULL AND "absolutaAte" > ${relogio.agora()}
          FOR SHARE`;
        if (!psicologo.length || !sessao.length)
          throw new Error('oauth identity expired');
        const atual = await tx.integracaoGoogle.findFirst({
          where: {
            clinicaId: pendente.user.clinicaId,
            psicologoId: pendente.user.psicologoId,
            revogadoEm: null,
          },
          select: { id: true },
        });
        if (atual) {
          const ativo = await tx.compromisso.findFirst({
            where: {
              clinicaId: pendente.user.clinicaId,
              psicologoId: pendente.user.psicologoId,
              integracaoId: atual.id,
              estado: 'AGENDADO',
            },
            select: { id: true },
          });
          if (ativo) throw new Error('active appointments');
          await tx.integracaoGoogle.updateMany({
            where: {
              id: atual.id,
              clinicaId: pendente.user.clinicaId,
              psicologoId: pendente.user.psicologoId,
              revogadoEm: null,
            },
            data: { revogadoEm: relogio.agora() },
          });
        }
        await tx.integracaoGoogle.create({
          data: {
            id,
            clinicaId: pendente.user.clinicaId,
            psicologoId: pendente.user.psicologoId,
            tipoConta: pendente.tipoConta,
            refreshTokenCifrado,
            conectadoEm: relogio.agora(),
          },
        });
        await this.auditoria.registrar(
          tx,
          pendente.user,
          'CONECTOU_GOOGLE',
          'IntegracaoGoogle',
          id,
        );
      });
      return `${destino}/agenda?google=conectado`;
    } catch {
      this.logger.error('falha no callback Google');
      return `${destino}/agenda?google=erro`;
    }
  }

  async estado(user: UsuarioAutenticado) {
    const linha = await this.tenant.runComoUsuario(user, (tx) =>
      tx.integracaoGoogle.findFirst({
        where: {
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          revogadoEm: null,
        },
        select: { id: true, tipoConta: true, conectadoEm: true },
      }),
    );
    return linha
      ? {
          conectado: true,
          tipoConta: linha.tipoConta,
          conectadoEm: linha.conectadoEm,
        }
      : { conectado: false };
  }

  async desconectar(user: UsuarioAutenticado): Promise<{ desconectado: true }> {
    const linha = await this.tenant.runComoUsuario(user, async (tx) => {
      const achada = await tx.integracaoGoogle.findFirst({
        where: {
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          revogadoEm: null,
        },
      });
      if (!achada) return null;
      const ativo = await tx.compromisso.findFirst({
        where: {
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          integracaoId: achada.id,
          estado: 'AGENDADO',
        },
        select: { id: true },
      });
      if (ativo)
        throw new ConflictException(
          'Cancele compromissos antes de desconectar Google',
        );
      await tx.integracaoGoogle.updateMany({
        where: {
          id: achada.id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          revogadoEm: null,
        },
        data: { revogadoEm: relogio.agora() },
      });
      await this.auditoria.registrar(
        tx,
        user,
        'DESCONECTOU_GOOGLE',
        'IntegracaoGoogle',
        achada.id,
      );
      return achada;
    });
    if (!linha) throw new NotFoundException(CONEXAO_NAO_ENCONTRADA);
    const token = this.decifrarToken(user, linha);
    try {
      await this.google.revogar(token);
    } catch {
      throw new ServiceUnavailableException('Google indisponivel');
    }
    return { desconectado: true };
  }

  async criar(
    user: UsuarioAutenticado,
    pacienteId: string,
    dados: { inicio: string; fim: string; modalidade: 'PRESENCIAL' | 'REMOTA' },
  ) {
    const inicio = new Date(dados.inicio);
    const fim = new Date(dados.fim);
    if (
      !Number.isFinite(inicio.getTime()) ||
      !Number.isFinite(fim.getTime()) ||
      fim <= inicio
    )
      throw new ConflictException('Periodo invalido');
    const id = randomUUID();
    // Calendar exige base32hex: apenas 0-9 e a-v (ID estavel para retentativa).
    const googleEventId = randomBytes(20).toString('hex');
    const preparado = await this.tenant.runComoUsuario(user, async (tx) => {
      await this.travarAgenda(tx, user);
      const paciente = await tx.paciente.findFirst({
        where: {
          id: pacienteId,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          excluidoEm: null,
        },
        select: { id: true },
      });
      if (!paciente) return { ausente: true as const };
      const conexao = await this.conexao(tx, user);
      if (!conexao) return { semGoogle: true as const };
      if (await this.conflito(tx, user, inicio, fim))
        throw new ConflictException('Horario em conflito');
      const registro = await tx.compromisso.create({
        data: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          pacienteId,
          integracaoId: conexao.id,
          inicio,
          fim,
          modalidade: dados.modalidade,
          googleEventId,
          sincronizacao: 'PENDENTE',
          atualizadoEm: relogio.agora(),
        },
      });
      await this.auditoria.registrar(
        tx,
        user,
        'CRIOU_COMPROMISSO',
        'Compromisso',
        id,
      );
      return { registro, token: this.decifrarToken(user, conexao) };
    });
    if ('ausente' in preparado)
      throw new NotFoundException('Paciente nao encontrado');
    if ('semGoogle' in preparado)
      throw new ConflictException('Conecte uma conta Google antes');
    const sync = await this.sincronizar(
      user,
      preparado.registro,
      preparado.token,
      'criar',
    );
    return this.resposta(sync);
  }

  async listar(user: UsuarioAutenticado, pacienteId: string) {
    const linhas = await this.tenant.runComoUsuario(user, async (tx) => {
      const paciente = await tx.paciente.findFirst({
        where: {
          id: pacienteId,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          excluidoEm: null,
        },
        select: { id: true },
      });
      if (!paciente) return null;
      const lista = await tx.compromisso.findMany({
        where: {
          pacienteId,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
        },
        orderBy: { inicio: 'desc' },
        take: 200,
      });
      await this.auditoria.registrar(
        tx,
        user,
        'LISTOU',
        'Compromisso',
        pacienteId,
      );
      return lista;
    });
    if (!linhas) throw new NotFoundException('Paciente nao encontrado');
    return linhas.map((l) => this.resposta(l));
  }

  async listarAgendaGeral(
    user: UsuarioAutenticado,
    inicioIso: string,
    fimIso: string,
  ) {
    const inicio = new Date(inicioIso);
    const fim = new Date(fimIso);
    const intervaloMs = fim.getTime() - inicio.getTime();
    if (
      !Number.isFinite(inicio.getTime()) ||
      !Number.isFinite(fim.getTime()) ||
      intervaloMs <= 0 ||
      intervaloMs > 31 * 24 * 60 * 60 * 1000
    ) {
      throw new BadRequestException('Intervalo invalido');
    }
    const linhas = await this.tenant.runComoUsuario(user, async (tx) => {
      const lista = await tx.compromisso.findMany({
        where: {
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          inicio: { lt: fim },
          fim: { gt: inicio },
        },
        orderBy: { inicio: 'asc' },
        take: 500,
      });
      await this.auditoria.registrar(tx, user, 'LISTOU', 'Compromisso');
      return lista;
    });
    return linhas.map((linha) => this.resposta(linha));
  }

  async editar(
    user: UsuarioAutenticado,
    id: string,
    dados: { inicio: string; fim: string; modalidade: 'PRESENCIAL' | 'REMOTA' },
  ) {
    const inicio = new Date(dados.inicio);
    const fim = new Date(dados.fim);
    if (
      !Number.isFinite(inicio.getTime()) ||
      !Number.isFinite(fim.getTime()) ||
      fim <= inicio
    )
      throw new ConflictException('Periodo invalido');
    const pendente = await this.prepararAlteracao(
      user,
      id,
      async (tx, existente) => {
        await this.travarAgenda(tx, user);
        if (await this.conflito(tx, user, inicio, fim, id))
          throw new ConflictException('Horario em conflito');
        const conexao = existente.integracaoId
          ? await tx.integracaoGoogle.findFirst({
              where: {
                id: existente.integracaoId,
                clinicaId: user.clinicaId,
                psicologoId: user.psicologoId,
                revogadoEm: null,
              },
            })
          : null;
        if (!conexao)
          throw new ConflictException(
            'Conta Google do compromisso desconectada',
          );
        const atualizado = await tx.compromisso.update({
          where: { id },
          data: {
            inicio,
            fim,
            modalidade: dados.modalidade,
            meetUrlCifrada:
              dados.modalidade === 'PRESENCIAL'
                ? null
                : existente.meetUrlCifrada,
            sincronizacao: 'PENDENTE',
            atualizadoEm: this.proximaVersao(existente.atualizadoEm),
          },
        });
        await this.auditoria.registrar(
          tx,
          user,
          'EDITOU_COMPROMISSO',
          'Compromisso',
          id,
        );
        return {
          registro: atualizado,
          token: this.decifrarToken(user, conexao),
          eventoId: existente.googleEventId,
        };
      },
    );
    if (!pendente) throw new NotFoundException(NAO_ENCONTRADO);
    const sync = await this.sincronizar(
      user,
      pendente.registro,
      pendente.token,
      'alterar',
      pendente.eventoId,
    );
    return this.resposta(sync);
  }

  async cancelar(user: UsuarioAutenticado, id: string) {
    const pendente = await this.prepararAlteracao(
      user,
      id,
      async (tx, existente) => {
        const conexao = existente.integracaoId
          ? await tx.integracaoGoogle.findFirst({
              where: {
                id: existente.integracaoId,
                clinicaId: user.clinicaId,
                psicologoId: user.psicologoId,
                revogadoEm: null,
              },
            })
          : null;
        const token = conexao ? this.decifrarToken(user, conexao) : null;
        if (existente.googleEventId && !token)
          throw new ConflictException(
            'Conta Google do compromisso desconectada',
          );
        const atualizado = await tx.compromisso.update({
          where: { id },
          data: {
            estado: 'CANCELADO',
            meetUrlCifrada: null,
            sincronizacao: existente.googleEventId
              ? 'PENDENTE'
              : existente.sincronizacao,
            atualizadoEm: this.proximaVersao(existente.atualizadoEm),
          },
        });
        await this.auditoria.registrar(
          tx,
          user,
          'CANCELOU_COMPROMISSO',
          'Compromisso',
          id,
        );
        return {
          registro: atualizado,
          token,
          eventoId: existente.googleEventId,
        };
      },
    );
    if (!pendente) throw new NotFoundException(NAO_ENCONTRADO);
    if (pendente.token && pendente.eventoId) {
      try {
        await this.google.cancelarEvento(pendente.token, pendente.eventoId);
      } catch {
        await this.marcarFalhou(user, id, pendente.registro.atualizadoEm);
        throw new ServiceUnavailableException('Google indisponivel');
      }
      await this.marcarSincronizado(user, id, pendente.registro.atualizadoEm);
      return this.resposta({
        ...pendente.registro,
        sincronizacao: 'SINCRONIZADO',
      });
    }
    return this.resposta(pendente.registro);
  }

  async mudarEstado(
    user: UsuarioAutenticado,
    id: string,
    estado: 'REALIZADO' | 'FALTOU',
  ) {
    const linha = await this.prepararAlteracao(
      user,
      id,
      async (tx, existente) => {
        const atualizado = await tx.compromisso.update({
          where: { id },
          data: {
            estado,
            atualizadoEm: this.proximaVersao(existente.atualizadoEm),
          },
        });
        await this.auditoria.registrar(
          tx,
          user,
          'ALTEROU_ESTADO_COMPROMISSO',
          'Compromisso',
          id,
        );
        return atualizado;
      },
    );
    if (!linha) throw new NotFoundException(NAO_ENCONTRADO);
    return this.resposta(linha);
  }

  private async prepararAlteracao<T>(
    user: UsuarioAutenticado,
    id: string,
    fn: (
      tx: Prisma.TransactionClient,
      existente: NonNullable<
        Awaited<ReturnType<AgendaGoogleService['buscarCompromisso']>>
      >,
    ) => Promise<T>,
  ): Promise<T | null> {
    return this.tenant.runComoUsuario(user, async (tx) => {
      const existente = await this.buscarCompromisso(tx, user, id);
      if (!existente) return null;
      if (existente.estado !== 'AGENDADO')
        throw new ConflictException('Compromisso finalizado');
      return fn(tx, existente);
    });
  }

  private buscarCompromisso(
    tx: Prisma.TransactionClient,
    user: UsuarioAutenticado,
    id: string,
  ) {
    return tx.compromisso.findFirst({
      where: { id, clinicaId: user.clinicaId, psicologoId: user.psicologoId },
      include: { paciente: { select: { id: true } } },
    });
  }

  private async sincronizar(
    user: UsuarioAutenticado,
    registro: {
      id: string;
      googleEventId: string | null;
      inicio: Date;
      fim: Date;
      modalidade: string;
      meetUrlCifrada?: string | null;
      atualizadoEm: Date;
    },
    token: string,
    acao: 'criar' | 'alterar',
    idGoogle?: string | null,
  ) {
    const evento: EventoGoogle = {
      id: registro.googleEventId ?? '',
      inicio: registro.inicio.toISOString(),
      fim: registro.fim.toISOString(),
      modalidade: registro.modalidade as 'PRESENCIAL' | 'REMOTA',
      solicitarMeet:
        registro.modalidade === 'REMOTA' && !registro.meetUrlCifrada,
    };
    try {
      const resultado =
        acao === 'criar'
          ? await this.google.criarEvento(token, evento)
          : await this.google.alterarEvento(
              token,
              idGoogle ?? evento.id,
              evento,
            );
      if (evento.modalidade === 'REMOTA' && !resultado.meetUrl) {
        await this.marcarFalhou(user, registro.id, registro.atualizadoEm);
        throw new ConflictException(
          'Google nao conseguiu criar o Meet para esta conta',
        );
      }
      if (evento.modalidade === 'PRESENCIAL' && resultado.meetUrl) {
        await this.marcarFalhou(user, registro.id, registro.atualizadoEm);
        throw new ServiceUnavailableException('Google indisponivel');
      }
      return await this.gravarResultado(
        user,
        registro.id,
        registro.atualizadoEm,
        resultado,
      );
    } catch (e) {
      if (e instanceof ConflictException) throw e;
      await this.marcarFalhou(user, registro.id, registro.atualizadoEm);
      throw new ServiceUnavailableException('Google indisponivel');
    }
  }

  private async gravarResultado(
    user: UsuarioAutenticado,
    id: string,
    versao: Date,
    resultado: ResultadoEventoGoogle,
  ) {
    return this.tenant.runComoUsuario(user, async (tx) => {
      const dados: Prisma.CompromissoUpdateInput = {
        googleEventId: resultado.id,
        sincronizacao: 'SINCRONIZADO',
        atualizadoEm: relogio.agora(),
      };
      dados.meetUrlCifrada = resultado.meetUrl
        ? this.cripto.cifrar(
            user.clinicaId,
            resultado.meetUrl,
            aadDe('Compromisso', 'meetUrlCifrada', id, user.psicologoId),
          )
        : null;
      const feito = await tx.compromisso.updateMany({
        where: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          atualizadoEm: versao,
          estado: 'AGENDADO',
          sincronizacao: 'PENDENTE',
        },
        data: dados,
      });
      if (feito.count !== 1)
        throw new ConflictException(
          'Compromisso alterado durante sincronizacao',
        );
      return tx.compromisso.findFirstOrThrow({
        where: { id, clinicaId: user.clinicaId, psicologoId: user.psicologoId },
      });
    });
  }

  private async marcarFalhou(
    user: UsuarioAutenticado,
    id: string,
    versao: Date,
  ) {
    await this.tenant.runComoUsuario(user, (tx) =>
      tx.compromisso.updateMany({
        where: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          atualizadoEm: versao,
          sincronizacao: 'PENDENTE',
        },
        data: { sincronizacao: 'FALHOU', atualizadoEm: relogio.agora() },
      }),
    );
  }
  private async marcarSincronizado(
    user: UsuarioAutenticado,
    id: string,
    versao: Date,
  ) {
    await this.tenant.runComoUsuario(user, (tx) =>
      tx.compromisso.updateMany({
        where: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          atualizadoEm: versao,
          sincronizacao: 'PENDENTE',
          estado: 'CANCELADO',
        },
        data: { sincronizacao: 'SINCRONIZADO', atualizadoEm: relogio.agora() },
      }),
    );
  }

  private async conexao(
    tx: Prisma.TransactionClient,
    user: UsuarioAutenticado,
  ) {
    return tx.integracaoGoogle.findFirst({
      where: {
        clinicaId: user.clinicaId,
        psicologoId: user.psicologoId,
        revogadoEm: null,
      },
    });
  }
  private decifrarToken(
    user: UsuarioAutenticado,
    l: { id: string; psicologoId: string; refreshTokenCifrado: string },
  ) {
    try {
      return this.cripto.decifrar(
        user.clinicaId,
        l.refreshTokenCifrado,
        aadDe('IntegracaoGoogle', 'refreshTokenCifrado', l.id, l.psicologoId),
      );
    } catch {
      this.logger.error('falha ao decifrar integracao Google');
      throw new ServiceUnavailableException('Google indisponivel');
    }
  }
  private resposta(l: {
    id: string;
    pacienteId?: string;
    inicio: Date;
    fim: Date;
    modalidade: string;
    estado: string;
    sincronizacao: string;
    meetUrlCifrada?: string | null;
    clinicaId?: string;
    psicologoId?: string;
  }) {
    let meetUrl: string | null = null;
    if (l.meetUrlCifrada && l.clinicaId && l.psicologoId) {
      try {
        meetUrl = this.cripto.decifrar(
          l.clinicaId,
          l.meetUrlCifrada,
          aadDe('Compromisso', 'meetUrlCifrada', l.id, l.psicologoId),
        );
      } catch {
        this.logger.error('falha ao decifrar Meet');
        throw new ServiceUnavailableException('Agenda indisponivel');
      }
    }
    return {
      id: l.id,
      ...(l.pacienteId ? { pacienteId: l.pacienteId } : {}),
      inicio: l.inicio,
      fim: l.fim,
      modalidade: l.modalidade,
      estado: l.estado,
      sincronizacao: l.sincronizacao,
      meetUrl,
    };
  }
  private async conflito(
    tx: Prisma.TransactionClient,
    user: UsuarioAutenticado,
    inicio: Date,
    fim: Date,
    ignorarId?: string,
  ) {
    return !!(await tx.compromisso.findFirst({
      where: {
        clinicaId: user.clinicaId,
        psicologoId: user.psicologoId,
        estado: 'AGENDADO',
        inicio: { lt: fim },
        fim: { gt: inicio },
        ...(ignorarId ? { id: { not: ignorarId } } : {}),
      },
      select: { id: true },
    }));
  }
  private async travarAgenda(
    tx: Prisma.TransactionClient,
    user: UsuarioAutenticado,
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${user.clinicaId}:${user.psicologoId}`}, 0))`;
  }
  private hashState(state: string) {
    return createHash('sha256').update(state).digest('hex');
  }
  private proximaVersao(anterior: Date): Date {
    return new Date(
      Math.max(relogio.agora().getTime(), anterior.getTime() + 1),
    );
  }
  private limparPendentes() {
    const agora = Date.now();
    for (const [hash, item] of this.pendentes)
      if (item.expiraEm <= agora) this.pendentes.delete(hash);
  }
  private destino() {
    const raw = process.env.PRAXIS_APP_URL;
    if (!raw)
      throw new ServiceUnavailableException('Agenda Google nao configurada');
    try {
      const u = new URL(raw);
      if (
        !['https:', 'http:'].includes(u.protocol) ||
        u.pathname !== '/' ||
        u.search ||
        u.hash
      )
        throw new Error();
      return u.origin;
    } catch {
      throw new ServiceUnavailableException('Agenda Google nao configurada');
    }
  }
}
