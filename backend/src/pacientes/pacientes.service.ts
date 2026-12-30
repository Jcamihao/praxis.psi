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
import {
  Prisma,
  type Documento,
  type EscalaAplicacao,
  type Paciente,
  type Pendencia,
  type PassaporteResposta,
} from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConsentimentoService } from '../consentimento/consentimento.service';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import {
  alertaDe,
  calcularTotal,
  ESCALAS,
  faixaDe,
  type InstrumentoEscala,
} from '../escalas/escalas.service';
import { aadGeracao } from '../geracao-ia/geracao-ia.tipos';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import type { CriarPacienteDto, EditarPacienteDto } from './pacientes.dto';

const TETO_LISTA = 500;
const NAO_ENCONTRADO = 'Paciente nao encontrado';
// Exclusao (item 26): texto FIXO e nao clinico no lugar do conteudo. Cada um e cifrado com o AAD
// da propria linha (nunca reaproveitado de outra).
const TOMBSTONE_NOME = 'Paciente excluido';
const TOMBSTONE_CONTEUDO = 'Conteudo excluido a pedido (LGPD)';
// O mapa da geracao e uma LISTA JSON (o executor itera sobre ele).
const TOMBSTONE_MAPA = '[]';
// Passaporte (item 80): as cinco colunas cifradas de PassaporteResposta, na mesma ordem da tabela.
const COLUNAS_PASSAPORTE = [
  'comoEstaCifrado',
  'sonoCifrado',
  'apetiteCifrado',
  'trazerCifrado',
  'semanaCifrado',
] as const;
// Exportacao (item 26, portabilidade): formato versionado. Teto de 2000 linhas por lista (documentos,
// consentimentos, convites, passaportes e sessoes manuais): acima disso = 413, sem montar o arquivo em memoria.
export const VERSAO_EXPORTACAO = 1;
const TETO_EXPORTACAO = 2000;
const EXPORTACAO_GRANDE =
  'Paciente com historico grande demais para exportar de uma vez';
// Texto fixo: o arquivo sai com dado clinico em claro. Sem palavras de segredo (o e2e confere).
const AVISO_EXPORTACAO =
  'Este arquivo contem dado clinico em claro, incluidas as respostas do passaporte do paciente e as pendencias e combinados da ficha. Guarde com seguranca e nao o envie por canal sem protecao.';
// SQLSTATE e codigo da funcao: P0002 = no_data_found; 22023 = tombstone faltando (corrida).
const SQL_NAO_ENCONTRADO = 'P0002';
const SQL_TOMBSTONE_AUSENTE = '22023';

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

  // Exportacao do paciente (LGPD, item 26): tudo o que o sistema guarda sobre UM paciente seu, em
  // claro. UMA transacao: as leituras, a decifra e a auditoria EXPORTOU. Se a decifra falha, a
  // auditoria nao e gravada e nada parcial sai (500). Sem I/O de rede. 404 = mesmo do resto.
  // Fora do arquivo: GeracaoIa (texto anonimizado e mapa sao transitorios), trilha de auditoria,
  // hashes, tokens, colunas *Cifrado e termo de consentimento (texto longo; sai so a versao).
  async exportar(user: UsuarioAutenticado, id: string) {
    const dono = {
      pacienteId: id,
      clinicaId: user.clinicaId,
      psicologoId: user.psicologoId,
    };
    return this.tenant.runComoUsuario(user, async (tx) => {
      const paciente = await this.buscar(tx, user, id);
      // 404 nao grava: nada foi exportado.
      if (!paciente) throw new NotFoundException(NAO_ENCONTRADO);
      // Teto = TETO + 1 linhas: basta saber se passou do limite, sem ler mais que isso.
      const consentimentos = await tx.consentimento.findMany({
        where: dono,
        orderBy: { seq: 'asc' },
        take: TETO_EXPORTACAO + 1,
        select: {
          id: true,
          seq: true,
          evento: true,
          termoVersao: true,
          origem: true,
          conviteId: true,
          criadoEm: true,
        },
      });
      const documentos = await tx.documento.findMany({
        where: dono,
        orderBy: { criadoEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
      });
      // Convite de consentimento e de passaporte saem no arquivo com as MESMAS colunas.
      const selectConvite = {
        id: true,
        estado: true,
        criadoEm: true,
        expiraEm: true,
        usadoEm: true,
      } as const;
      const convites = await tx.conviteConsentimento.findMany({
        where: dono,
        orderBy: { criadoEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
        select: selectConvite,
      });
      // Passaporte (item 80): convites sem conteudo (id e datas) e respostas decifradas, iguais
      // ao tratamento dos documentos. O token/hash do convite NAO entra no arquivo.
      const convitesPassaporte = await tx.passaporteConvite.findMany({
        where: dono,
        orderBy: { criadoEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
        select: selectConvite,
      });
      const respostasPassaporte = await tx.passaporteResposta.findMany({
        where: dono,
        orderBy: { respondidoEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
      });
      // Ficha de Evolucao (item 82): combinados e pendencias decifrados, iguais ao tratamento
      // dos documentos (fail-closed). Ordem da lista por criadoEm asc (as ABERTAS/CONCLUIDAS
      // vem marcadas no `estado`; a tela do front decide a ordem de mostrar).
      const pendencias = await tx.pendencia.findMany({
        where: dono,
        orderBy: { criadoEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
      });
      // Escalas Clinicas (item 83): as respostas cifradas saem DECIFRADAS no arquivo (direito
      // de copia — o titular tem direito as respostas, nao so ao total). Ordem da serie da
      // ficha: aplicadaEm asc, empate criadoEm asc. Fail-closed e teto iguais aos do passaporte.
      const escalas = await tx.escalaAplicacao.findMany({
        where: dono,
        orderBy: [{ aplicadaEm: 'asc' }, { criadoEm: 'asc' }],
        take: TETO_EXPORTACAO + 1,
      });
      // SessaoManual (item 81): metadado de datas em claro (nada cifrado, mesmo regime do
      // restante). Sai no MESMO formato ISO que o POST devolve (meia-noite UTC).
      const sessoesManuais = await tx.sessaoManual.findMany({
        where: dono,
        orderBy: { realizadaEm: 'asc' },
        take: TETO_EXPORTACAO + 1,
        select: { realizadaEm: true },
      });
      if (
        documentos.length > TETO_EXPORTACAO ||
        consentimentos.length > TETO_EXPORTACAO ||
        convites.length > TETO_EXPORTACAO ||
        convitesPassaporte.length > TETO_EXPORTACAO ||
        respostasPassaporte.length > TETO_EXPORTACAO ||
        pendencias.length > TETO_EXPORTACAO ||
        escalas.length > TETO_EXPORTACAO ||
        sessoesManuais.length > TETO_EXPORTACAO
      ) {
        throw new PayloadTooLargeException(EXPORTACAO_GRANDE);
      }
      const corpo = {
        versao: VERSAO_EXPORTACAO,
        geradoEm: new Date().toISOString(),
        paciente: {
          ...this.paraResposta(paciente),
          atualizadoEm: paciente.atualizadoEm,
        },
        consentimentos: consentimentos.map((c) => ({
          id: c.id,
          seq: c.seq,
          evento: c.evento,
          termoVersao: c.termoVersao,
          origem: c.origem,
          conviteId: c.conviteId,
          registradoEm: c.criadoEm,
        })),
        documentos: documentos.map((d) => ({
          id: d.id,
          tipo: d.tipo,
          status: d.status,
          dataSessao: d.dataSessao
            ? d.dataSessao.toISOString().slice(0, 10)
            : null,
          conteudo: this.textoDocumento(d),
          criadoEm: d.criadoEm,
          atualizadoEm: d.atualizadoEm,
          aprovadoEm: d.aprovadoEm,
          substituiId: d.substituiId,
        })),
        convites: convites.map((c) => ({
          id: c.id,
          estado: c.estado,
          criadoEm: c.criadoEm,
          expiraEm: c.expiraEm,
          usadoEm: c.usadoEm,
        })),
        convitesPassaporte: convitesPassaporte.map((c) => ({
          id: c.id,
          estado: c.estado,
          criadoEm: c.criadoEm,
          expiraEm: c.expiraEm,
          usadoEm: c.usadoEm,
        })),
        respostasPassaporte: respostasPassaporte.map((r) => ({
          id: r.id,
          conviteId: r.conviteId,
          respondidoEm: r.respondidoEm,
          comoEsta: this.notaPassaporte(r, 'comoEstaCifrado'),
          sono: this.notaPassaporte(r, 'sonoCifrado'),
          apetite: this.notaPassaporte(r, 'apetiteCifrado'),
          trazer: this.textoPassaporte(r, 'trazerCifrado'),
          semana: this.textoPassaporte(r, 'semanaCifrado'),
        })),
        // Pendencias e combinados decifrados (item 82): as datas saem em ISO pelo JSON e
        // `dataAlvo`/`concluidoEm` aceitam null (dia alvo e condicional; so CONCLUIDO tem data).
        pendencias: pendencias.map((p) => ({
          tipo: p.tipo,
          texto: this.textoPendencia(p),
          dataAlvo: p.dataAlvo,
          estado: p.estado,
          concluidoEm: p.concluidoEm,
          criadoEm: p.criadoEm,
        })),
        // Escalas clinicas decifradas (item 83, spec 8): as respostas vao INTEIRAS no arquivo
        // (direito de copia) e total/severidade/alerta sao RECALCULADOS das respostas com as
        // funcoes puras do modulo escalas (fonte unica — nada armazenado, nada duplicado).
        // `aplicadaEm` e o dia 'AAAA-MM-DD' (o mesmo formato do POST); `invalidadoEm` e ISO
        // completo ou null (o mesmo formato do invalidar). Ordem: aplicadaEm asc.
        escalas: escalas.map((e) => this.escalaExportada(e)),
        // Forma fixa do spec 8: so a data, no MESMO formato ISO que o POST devolve.
        sessoesManuais: sessoesManuais.map((s) => ({
          realizadaEm: s.realizadaEm.toISOString(),
        })),
        aviso: AVISO_EXPORTACAO,
      };
      // Trilha na MESMA transacao: sem ela, o arquivo nao sai.
      await this.auditoria.registrar(tx, user, 'EXPORTOU', 'Paciente', id);
      return corpo;
    });
  }

  // Texto de uma nota para a exportacao. Falha = 500 generico (nunca parcial), so o tipo no log.
  private textoDocumento(d: Documento): string {
    try {
      return this.cripto.decifrar(
        d.clinicaId,
        d.conteudoCifrado,
        aadDe('Documento', 'conteudoCifrado', d.id, d.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar documento: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  // Texto de uma coluna da resposta do passaporte para a exportacao. O AAD e o do gravador
  // publico (PassaporteResposta|coluna|id|psicologoId): linha ou coluna trocada nao decifra e o
  // erro fecha o pedido (500, nunca arquivo parcial). So a coluna vai para o log, nunca o texto.
  private textoPassaporte(
    r: PassaporteResposta,
    coluna: (typeof COLUNAS_PASSAPORTE)[number],
  ): string {
    try {
      return this.cripto.decifrar(
        r.clinicaId,
        r[coluna],
        aadDe('PassaporteResposta', coluna, r.id, r.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar passaporte: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  // Texto decifrado de uma pendencia/combinado para a exportacao (item 82). O AAD e o do
  // gravador (FichaService.criar: Pendencia|textoCifrado|id|psicologoId): linha trocada nao
  // decifra e o erro fecha o pedido (500, nunca arquivo parcial). So o tipo vai para o log.
  private textoPendencia(p: Pendencia): string {
    try {
      return this.cripto.decifrar(
        p.clinicaId,
        p.textoCifrado,
        aadDe('Pendencia', 'textoCifrado', p.id, p.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar pendencia: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  // Nota numerica da resposta do passaporte. O texto decifrou mas nao e numero finito (linha
  // corrompida) = o MESMO 500 generico da falha de decifragem: nunca NaN nem null no arquivo.
  // So o problema vai para o log, nunca o conteudo.
  private notaPassaporte(
    r: PassaporteResposta,
    coluna: (typeof COLUNAS_PASSAPORTE)[number],
  ): number {
    const nota = Number(this.textoPassaporte(r, coluna));
    if (!Number.isFinite(nota)) {
      this.logger.error('falha ao decifrar passaporte: nota nao numerica');
      throw new InternalServerErrorException();
    }
    return nota;
  }

  // Escala da exportacao (item 83, spec 8): abre o { respostas } com o AAD do gravador
  // (EscalasService.registrar: EscalaAplicacao|conteudoCifrado|id|psicologoId), revalida o
  // cracha (comprimento do instrumento, notas inteiras 0-3) e RECALCULA total/severidade/
  // alerta com as funcoes puras do modulo escalas — nada duplicado daqui. Linha que nao abre
  // (cifra trocada, AAD alheio, cracha furado) = o MESMO 500 generico das irmas: nunca arquivo
  // parcial. So o nome do erro vai para o log, nunca o conteudo.
  private escalaExportada(l: EscalaAplicacao) {
    const escala = ESCALAS[l.instrumento as InstrumentoEscala];
    let respostas: number[];
    try {
      if (!escala) throw new Error('instrumento desconhecido');
      const aberto = JSON.parse(
        this.cripto.decifrar(
          l.clinicaId,
          l.conteudoCifrado,
          aadDe('EscalaAplicacao', 'conteudoCifrado', l.id, l.psicologoId),
        ),
      ) as { respostas?: unknown };
      const v = aberto.respostas;
      if (
        !Array.isArray(v) ||
        v.length !== escala.itens ||
        !v.every(
          (n) =>
            typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 3,
        )
      ) {
        throw new Error('cracha invalido');
      }
      respostas = v as number[];
    } catch (erro) {
      this.logger.error(`falha ao decifrar escala: ${(erro as Error).name}`);
      throw new InternalServerErrorException();
    }
    const instrumento = l.instrumento as InstrumentoEscala;
    const total = calcularTotal(respostas);
    return {
      instrumento,
      aplicadaEm: l.aplicadaEm.toISOString().slice(0, 10),
      respostas,
      total,
      severidade: faixaDe(instrumento, total),
      alertaAutolesao: alertaDe(instrumento, respostas),
      estado: l.estado as 'VIGENTE' | 'INVALIDADA',
      invalidadoEm: l.invalidadoEm ? l.invalidadoEm.toISOString() : null,
    };
  }

  // Exclusao por ANONIMIZACAO (LGPD, item 26). Tudo numa transacao: a funcao SQL troca o
  // conteudo cifrado por tombstones (que o app calcula aqui) e marca excluidoEm. Sem I/O de rede.
  async excluir(user: UsuarioAutenticado, id: string) {
    const dono = { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
    try {
      const excluidoEm = await this.tenant.runComoUsuario(user, async (tx) => {
        // Sem pre-checagem: inexistente, alheio e ja excluido saem todos como P0002 da funcao
        // (mesmo 404), que tambem trava a linha do paciente.
        const docs = await tx.documento.findMany({
          where: { pacienteId: id, ...dono },
          select: { id: true },
        });
        // Geracao PRONTA ja nao tem texto cifrado (zerado no PRONTO): fica como esta.
        const geracoes = await tx.geracaoIa.findMany({
          where: { pacienteId: id, ...dono, estado: { not: 'PRONTO' } },
          select: { id: true },
        });
        const tombDocs: Record<string, string> = {};
        for (const d of docs) {
          tombDocs[d.id] = this.cripto.cifrar(
            user.clinicaId,
            TOMBSTONE_CONTEUDO,
            aadDe('Documento', 'conteudoCifrado', d.id, user.psicologoId),
          );
        }
        const tombGer: Record<string, { texto: string; mapa: string }> = {};
        for (const g of geracoes) {
          tombGer[g.id] = {
            texto: this.cripto.cifrar(
              user.clinicaId,
              TOMBSTONE_CONTEUDO,
              aadGeracao('textoCifrado', g.id, user.psicologoId),
            ),
            mapa: this.cripto.cifrar(
              user.clinicaId,
              TOMBSTONE_MAPA,
              aadGeracao('mapaCifrado', g.id, user.psicologoId),
            ),
          };
        }
        const nomeT = this.cripto.cifrar(
          user.clinicaId,
          TOMBSTONE_NOME,
          aadDe('Paciente', 'nomeCifrado', id, user.psicologoId),
        );
        const [linha] = await tx.$queryRaw<{ excluidoEm: Date }[]>`
          SELECT anonimizar_paciente(${id}, ${nomeT}, ${JSON.stringify(tombDocs)}::jsonb, ${JSON.stringify(tombGer)}::jsonb) AS "excluidoEm"`;
        // Passaporte (item 80): mesma transacao, logo depois. As cinco colunas cifradas de cada
        // resposta viram tombstone (AAD proprio por linha E coluna, nunca reaproveitado) e o
        // convite PENDENTE e cancelado pela funcao.
        const respostas = await tx.passaporteResposta.findMany({
          where: { pacienteId: id, ...dono },
          select: { id: true },
        });
        const tombPass: Record<string, Record<string, string>> = {};
        for (const r of respostas) {
          const t: Record<string, string> = {};
          for (const coluna of COLUNAS_PASSAPORTE) {
            t[coluna] = this.cripto.cifrar(
              user.clinicaId,
              TOMBSTONE_CONTEUDO,
              aadDe('PassaporteResposta', coluna, r.id, user.psicologoId),
            );
          }
          tombPass[r.id] = t;
        }
        // O retorno void nao e legivel pelo Prisma: a subconsulta devolve 1 e so.
        await tx.$queryRaw`SELECT 1 FROM (SELECT anonimizar_passaporte(${id}, ${JSON.stringify(tombPass)}::jsonb)) AS t`;
        // Ficha de Evolucao (item 82): mesma transacao, logo depois. O texto cifrado de cada
        // pendencia (aberta OU concluida) vira tombstone com AAD proprio da linha (nunca
        // reaproveitado); estado, dataAlvo, concluidoEm e criadoEm ficam intactos na funcao irma.
        const pendencias = await tx.pendencia.findMany({
          where: { pacienteId: id, ...dono },
          select: { id: true },
        });
        const tombFicha: Record<string, string> = {};
        for (const p of pendencias) {
          tombFicha[p.id] = this.cripto.cifrar(
            user.clinicaId,
            TOMBSTONE_CONTEUDO,
            aadDe('Pendencia', 'textoCifrado', p.id, user.psicologoId),
          );
        }
        await tx.$queryRaw`SELECT 1 FROM (SELECT anonimizar_pendencia(${id}, ${JSON.stringify(tombFicha)}::jsonb)) AS t`;
        // Escalas Clinicas (item 83): mesma transacao, logo depois. O conteudo cifrado de cada
        // aplicacao (VIGENTE OU INVALIDADA) vira tombstone com AAD proprio da linha (nunca
        // reaproveitado); instrumento, aplicadaEm, estado, invalidadoEm e criadoEm ficam
        // intactos na funcao irma.
        const escalasApp = await tx.escalaAplicacao.findMany({
          where: { pacienteId: id, ...dono },
          select: { id: true },
        });
        const tombEscalas: Record<string, string> = {};
        for (const esc of escalasApp) {
          tombEscalas[esc.id] = this.cripto.cifrar(
            user.clinicaId,
            TOMBSTONE_CONTEUDO,
            aadDe(
              'EscalaAplicacao',
              'conteudoCifrado',
              esc.id,
              user.psicologoId,
            ),
          );
        }
        await tx.$queryRaw`SELECT 1 FROM (SELECT anonimizar_escala(${id}, ${JSON.stringify(tombEscalas)}::jsonb)) AS t`;
        // Trilha na MESMA transacao: se ela falhar, a exclusao inteira desfaz.
        await this.auditoria.registrar(tx, user, 'EXCLUIU', 'Paciente', id);
        return linha.excluidoEm;
      });
      return { excluidoEm: excluidoEm.toISOString() };
    } catch (e) {
      throw this.traduzirErroDaFuncao(e);
    }
  }

  // Erro da funcao SQL vira resposta de negocio; qualquer outro erro sobe como esta.
  private traduzirErroDaFuncao(e: unknown): unknown {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      const codigo = (e.meta as { code?: string } | undefined)?.code;
      if (codigo === SQL_NAO_ENCONTRADO)
        return new NotFoundException(NAO_ENCONTRADO);
      if (codigo === SQL_TOMBSTONE_AUSENTE) {
        return new ConflictException(
          'Paciente mudou durante a exclusao; tente de novo',
        );
      }
    }
    return e;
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
