import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Paciente, Prisma } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConsentimentoService } from '../consentimento/consentimento.service';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { aadGeracao } from '../geracao-ia/geracao-ia.tipos';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import type {
  CriarPacienteDto,
  EditarPacienteDto,
  ExcluirPacienteDto,
} from './pacientes.dto';

const TETO_LISTA = 500;
const NAO_ENCONTRADO = 'Paciente nao encontrado';
// Exportacao em um arquivo so: acima disso, 413 com mensagem (sem paginar um prontuario).
export const TETO_EXPORTACAO_DOCUMENTOS = 5000;
// Tombstones (item 26): textos fixos cifrados com o AAD de cada linha. Nao sao dado pessoal.
const EXCLUIDO_NOME = '[paciente excluído]';
const EXCLUIDO_CONTEUDO = '[conteúdo excluído a pedido do titular]';
const EXCLUIDO_TEXTO = '[texto excluído a pedido do titular]';
const EXCLUIDO_MAPA = '[]';

// campo da API -> coluna cifrada. A coluna entra no AAD (cifrado nao troca de coluna).
const COLUNAS = {
  nome: 'nomeCifrado',
  nascimento: 'nascimentoCifrado',
  telefone: 'telefoneCifrado',
  email: 'emailCifrado',
} as const;
type Campo = keyof typeof COLUNAS;
const CAMPOS = Object.keys(COLUNAS) as Campo[];

// nome nunca e null (coluna NOT NULL); os outros 3 aceitam null (limpar).
type Cifrados = {
  nomeCifrado?: string;
  nascimentoCifrado?: string | null;
  telefoneCifrado?: string | null;
  emailCifrado?: string | null;
};

// UNICO lugar que cifra e decifra paciente. Nunca loga nome, nascimento, telefone nem e-mail
// (nem em excecao): so o tipo do erro. Clinica e psicologo SEMPRE do token, nunca do corpo.
@Injectable()
export class PacientesService {
  private readonly logger = new Logger(PacientesService.name);

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly cripto: CriptografiaService,
    private readonly auditoria: AuditoriaService,
    private readonly consentimento: ConsentimentoService,
  ) {}

  async criar(user: UsuarioAutenticado, dto: CriarPacienteDto) {
    // id no app, antes do INSERT: ele entra no AAD.
    const id = randomUUID();
    const cifrados = this.cifrar(user, id, dto);
    // Auditoria na MESMA transacao: se a trilha falhar, o paciente nao fica criado.
    const linha = await this.tenant.runComoUsuario(user, async (tx) => {
      const criado = await tx.paciente.create({
        data: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          nomeCifrado: cifrados.nomeCifrado!,
          ...cifrados,
        },
      });
      await this.auditoria.registrar(tx, user, 'CRIOU', 'Paciente', id);
      return criado;
    });
    return this.paraResposta(linha);
  }

  async listar(user: UsuarioAutenticado) {
    const { linhas, estados } = await this.tenant.runComoUsuario(
      user,
      async (tx) => {
        const achadas = await tx.paciente.findMany({
          where: {
            clinicaId: user.clinicaId,
            psicologoId: user.psicologoId,
            excluidoEm: null,
          },
          orderBy: { criadoEm: 'asc' },
          take: TETO_LISTA,
        });
        await this.auditoria.registrar(tx, user, 'LISTOU', 'Paciente');
        // UMA consulta para todos os pacientes (sem N+1).
        const estados = await this.consentimento.estadosDe(
          tx,
          user,
          achadas.map((a) => a.id),
        );
        return { linhas: achadas, estados };
      },
    );
    return linhas
      .map((l) => ({
        ...this.paraResposta(l),
        consentimento: estados.get(l.id) ?? 'NENHUM',
      }))
      .sort((a, b) =>
        a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }),
      );
  }

  async obter(user: UsuarioAutenticado, id: string) {
    const { linha, estado } = await this.tenant.runComoUsuario(
      user,
      async (tx) => {
        const achado = await this.buscar(tx, user, id);
        // 404 nao grava: nao existe leitura a registrar.
        if (!achado) return { linha: null, estado: null };
        await this.auditoria.registrar(tx, user, 'LEU', 'Paciente', id);
        return {
          linha: achado,
          estado: await this.consentimento.estadoDe(tx, user, id),
        };
      },
    );
    if (!linha) throw new NotFoundException(NAO_ENCONTRADO);
    return { ...this.paraResposta(linha), consentimento: estado };
  }

  async atualizar(
    user: UsuarioAutenticado,
    id: string,
    dto: EditarPacienteDto,
  ) {
    const cifrados = this.cifrar(user, id, dto);
    if (Object.keys(cifrados).length === 0) {
      throw new BadRequestException('Informe ao menos um campo');
    }
    const linha = await this.tenant.runComoUsuario(user, async (tx) => {
      const r = await tx.paciente.updateMany({
        where: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          excluidoEm: null,
        },
        data: cifrados,
      });
      if (r.count !== 1) return null;
      await this.auditoria.registrar(tx, user, 'EDITOU', 'Paciente', id);
      return this.buscar(tx, user, id);
    });
    if (!linha) throw new NotFoundException(NAO_ENCONTRADO);
    return this.paraResposta(linha);
  }

  // Excluido (item 26) = 404, como alheio e inexistente.
  private buscar(
    tx: Prisma.TransactionClient,
    user: UsuarioAutenticado,
    id: string,
  ) {
    return tx.paciente.findFirst({
      where: {
        id,
        clinicaId: user.clinicaId,
        psicologoId: user.psicologoId,
        excluidoEm: null,
      },
    });
  }

  // LGPD (item 26): tudo que o psicologo dono tem do paciente, em um JSON. Auditoria EXPORTOU na
  // mesma transacao. Nunca inclui hash, token, coluna *Cifrado, texto da IA nem mapa.
  async exportar(
    user: UsuarioAutenticado,
    id: string,
    teto = TETO_EXPORTACAO_DOCUMENTOS,
  ) {
    const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
    const colhido = await this.tenant.runComoUsuario(user, async (tx) => {
      const paciente = await tx.paciente.findFirst({
        where: { id, ...dono, excluidoEm: null },
      });
      if (!paciente) return null;
      const total = await tx.documento.count({
        where: { pacienteId: id, ...dono },
      });
      if (total > teto) {
        throw new PayloadTooLargeException(
          `Paciente com documentos demais para exportar em um arquivo (limite ${teto})`,
        );
      }
      const documentos = await tx.documento.findMany({
        where: { pacienteId: id, ...dono },
        orderBy: { criadoEm: 'asc' },
      });
      const consentimentos = await tx.consentimento.findMany({
        where: { pacienteId: id, ...dono },
        orderBy: { seq: 'asc' },
      });
      const convites = await tx.conviteConsentimento.findMany({
        where: { pacienteId: id, ...dono },
        orderBy: { criadoEm: 'asc' },
      });
      const geracoes = await tx.geracaoIa.findMany({
        where: { pacienteId: id, ...dono },
        orderBy: { criadoEm: 'asc' },
      });
      // Acessos: so as linhas deste psicologo sobre o paciente e os seus documentos/pedidos.
      const recursoIds = [
        id,
        ...documentos.map((d) => d.id),
        ...geracoes.map((g) => g.id),
      ];
      const acessos = await tx.auditoria.findMany({
        where: {
          ...dono,
          recurso: {
            in: ['Paciente', 'Documento', 'GeracaoIa', 'Consentimento'],
          },
          recursoId: { in: recursoIds },
        },
        orderBy: { criadoEm: 'asc' },
        select: { criadoEm: true, acao: true, recurso: true },
      });
      await this.auditoria.registrar(tx, user, 'EXPORTOU', 'Paciente', id);
      return {
        paciente,
        documentos,
        consentimentos,
        convites,
        geracoes,
        acessos,
      };
    });
    if (!colhido) throw new NotFoundException(NAO_ENCONTRADO);
    const {
      paciente,
      documentos,
      consentimentos,
      convites,
      geracoes,
      acessos,
    } = colhido;
    return {
      versao: 1,
      geradoEm: new Date().toISOString(),
      paciente: this.paraResposta(paciente),
      consentimentos: consentimentos.map((c) => ({
        seq: c.seq,
        evento: c.evento,
        origem: c.origem,
        termoVersao: c.termoVersao,
        termoTexto: c.termoTexto,
        criadoEm: c.criadoEm,
      })),
      documentos: documentos.map((d) => ({
        id: d.id,
        tipo: d.tipo,
        status: d.status,
        dataSessao: d.dataSessao
          ? d.dataSessao.toISOString().slice(0, 10)
          : null,
        geradoPorIa: d.geradoPorIa,
        substituiId: d.substituiId,
        criadoEm: d.criadoEm,
        aprovadoEm: d.aprovadoEm,
        conteudo: this.decifrarDe(
          d.clinicaId,
          d.conteudoCifrado,
          aadDe('Documento', 'conteudoCifrado', d.id, d.psicologoId),
        ),
      })),
      convites: convites.map((c) => ({
        estado: c.estado,
        criadoEm: c.criadoEm,
        expiraEm: c.expiraEm,
        usadoEm: c.usadoEm,
      })),
      pedidosDeIa: geracoes.map((g) => ({
        id: g.id,
        tipoDocumento: g.tipoDocumento,
        estado: g.estado,
        criadoEm: g.criadoEm,
        finalizadoEm: g.finalizadoEm,
        documentoId: g.documentoId,
      })),
      acessos,
    };
  }

  // Exclusao por ANONIMIZACAO (item 26): a funcao do banco troca o cifrado por tombstones validos,
  // apaga os identificadores e cancela convites. Tudo numa transacao com a auditoria EXCLUIU.
  async excluir(user: UsuarioAutenticado, id: string, dto: ExcluirPacienteDto) {
    // O pipe ja recusa; a conferencia aqui impede que outro chamador pule a confirmacao.
    if (dto.confirmacao !== 'EXCLUIR') {
      throw new BadRequestException('Confirmacao invalida');
    }
    const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
    const excluidoEm = await this.tenant.runComoUsuario(user, async (tx) => {
      const paciente = await tx.paciente.findFirst({
        where: { id, ...dono, excluidoEm: null },
        select: { id: true },
      });
      if (!paciente) return null;
      const documentos = await tx.documento.findMany({
        where: { pacienteId: id, ...dono },
        select: { id: true },
      });
      const geracoes = await tx.geracaoIa.findMany({
        where: { pacienteId: id, ...dono, estado: { not: 'PRONTO' } },
        select: { id: true },
      });
      const { psicologoId, clinicaId } = user;
      const cifrar = (texto: string, aad: string) =>
        this.cripto.cifrar(clinicaId, texto, aad);
      const tombDocs = Object.fromEntries(
        documentos.map((d) => [
          d.id,
          cifrar(
            EXCLUIDO_CONTEUDO,
            aadDe('Documento', 'conteudoCifrado', d.id, psicologoId),
          ),
        ]),
      );
      const tombGer = Object.fromEntries(
        geracoes.map((g) => [
          g.id,
          {
            texto: cifrar(
              EXCLUIDO_TEXTO,
              aadGeracao('textoCifrado', g.id, psicologoId),
            ),
            mapa: cifrar(
              EXCLUIDO_MAPA,
              aadGeracao('mapaCifrado', g.id, psicologoId),
            ),
          },
        ]),
      );
      const tombNome = cifrar(
        EXCLUIDO_NOME,
        aadDe('Paciente', 'nomeCifrado', id, psicologoId),
      );
      try {
        const [linha] = await tx.$queryRaw<{ excluidoEm: Date }[]>`
          SELECT anonimizar_paciente(${id}, ${tombNome}, ${JSON.stringify(tombDocs)}::jsonb, ${JSON.stringify(tombGer)}::jsonb) AS "excluidoEm"`;
        await this.auditoria.registrar(tx, user, 'EXCLUIU', 'Paciente', id);
        return linha.excluidoEm;
      } catch (e) {
        // Erro da funcao: a transacao inteira volta (nada e gravado). So o tipo vai ao log.
        const msg = (e as Error).message ?? '';
        if (msg.includes('Paciente nao encontrado')) {
          throw new NotFoundException(NAO_ENCONTRADO);
        }
        if (msg.includes('Tombstone')) {
          throw new ConflictException(
            'Paciente mudou durante a exclusao: tente de novo',
          );
        }
        this.logger.error(`falha ao excluir paciente: ${(e as Error).name}`);
        throw new InternalServerErrorException();
      }
    });
    if (!excluidoEm) throw new NotFoundException(NAO_ENCONTRADO);
    return { ok: true, excluidoEm: excluidoEm.toISOString() };
  }

  private decifrarDe(clinicaId: string, valor: string, aad: string): string {
    try {
      return this.cripto.decifrar(clinicaId, valor, aad);
    } catch (e) {
      this.logger.error(
        `falha ao decifrar na exportacao: ${(e as Error).name}`,
      );
      throw new InternalServerErrorException();
    }
  }

  // Cifra so os campos presentes (undefined = nao mexe; null = limpa, so nos opcionais).
  private cifrar(
    user: UsuarioAutenticado,
    id: string,
    dto: { nome?: string } & Partial<
      Record<Exclude<Campo, 'nome'>, string | null>
    >,
  ): Cifrados {
    const saida: Record<string, string | null> = {};
    for (const campo of CAMPOS) {
      const v = dto[campo];
      if (v === undefined) continue;
      saida[COLUNAS[campo]] =
        v === null
          ? null
          : this.cripto.cifrar(
              user.clinicaId,
              v,
              aadDe('Paciente', COLUNAS[campo], id, user.psicologoId),
            );
    }
    return saida;
  }

  // So o nome, decifrado (a geracao por IA precisa dele para anonimizar). Falha = 500 generico.
  nomeDe(
    l: Pick<Paciente, 'id' | 'clinicaId' | 'psicologoId' | 'nomeCifrado'>,
  ) {
    try {
      return this.cripto.decifrar(
        l.clinicaId,
        l.nomeCifrado,
        aadDe('Paciente', COLUNAS.nome, l.id, l.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar paciente: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  private paraResposta(l: Paciente) {
    const ler = (campo: Campo) => {
      const valor = l[COLUNAS[campo]];
      return valor === null
        ? null
        : this.cripto.decifrar(
            l.clinicaId,
            valor,
            aadDe('Paciente', COLUNAS[campo], l.id, l.psicologoId),
          );
    };
    try {
      return {
        id: l.id,
        nome: ler('nome')!,
        nascimento: ler('nascimento'),
        telefone: ler('telefone'),
        email: ler('email'),
        criadoEm: l.criadoEm,
      };
    } catch (e) {
      // So o tipo: a excecao nao carrega texto da coluna, mas nao arriscamos.
      this.logger.error(`falha ao decifrar paciente: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }
}
