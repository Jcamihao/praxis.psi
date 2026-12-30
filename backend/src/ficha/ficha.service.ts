import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import type { CriarPendenciaDto, FiltroPendencia } from './ficha.dto';

type Dono = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

// Mesmos corpos 404 das rotas irmas (spec 5): paciente inexistente/alheio = o MESMO corpo da
// rota de pacientes; pendencia inexistente, de colega OU ja concluida = o MESMO corpo (a
// UPDATE condicional por estado='ABERTO' nao deixa oraculo de "ja estava concluida").
const NAO_ENCONTRADO = 'Paciente nao encontrado';
const PENDENCIA_NAO_ENCONTRADA = 'Pendencia nao encontrada';
const DATA_INVALIDA = 'Data invalida';

// Teto da lista da ficha (spec 5). So esses textos sao decifrados.
const TETO_LISTA = 100;

// Teto PROPRIO do panorama (spec 5): so as 50 primeiras abertas. O teto entra no TAKE da
// query (depois da ordem), nunca em fatia depois — menos linhas lidas e decifradas.
const TETO_PANORAMA = 50;

// Corte do trecho da ultima evolucao (spec 5): texto <= limite volta INTACTO; acima do
// limite, corta no ULTIMO espaco que mantem o prefixo <= limite — nunca quebra palavra,
// nunca reticencias (a tela decide como mostrar). UNICO caso de corte duro (por caractere):
// a primeira palavra sozinha ja passa do limite e nao ha espaco antes dela para cortar; ai o
// prefixo sai cortado em `limite` (excecao deliberada, comentada e testada no unit).
export function cortarPorPalavra(texto: string, limite = 600): string {
  if (texto.length <= limite) return texto;
  const corte = texto.lastIndexOf(' ', limite);
  if (corte === -1) return texto.slice(0, limite); // unica quebra de palavra possivel
  return texto.slice(0, corte);
}

// AAAA-MM-DD: a MESMA convencao das rotas de documentos (DocumentosService.dia) — dataSessao
// e @db.Date (um dia, nao um instante), e o front ja consome assim la.
const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

// Data no dia UTC (meia-noite): dataAlvo e dia, nao instante — a MESMA regua de Retornos
// (mesmo helper, mesma razao: comparar instantes rejeitaria a borda em data pura).
const diaDe = (d: Date) =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

// Linha viva como a SELECT do listar devolve (deciframos com o AAD da PROPRIA linha).
type LinhaPendencia = {
  id: string;
  clinicaId: string;
  psicologoId: string;
  tipo: string;
  textoCifrado: string;
  dataAlvo: Date | null;
  estado: string;
  concluidoEm: Date | null;
  criadoEm: Date;
};

// Linha do Documento EVOLUCAO como o select do panorama devolve (deciframos com o AAD da
// PROPRIA linha, no mesmo caminho de DocumentosService).
type LinhaEvolucao = {
  id: string;
  clinicaId: string;
  psicologoId: string;
  dataSessao: Date | null;
  atualizadoEm: Date;
  conteudoCifrado: string;
};

const SELECAO_EVO = {
  id: true,
  clinicaId: true,
  psicologoId: true,
  dataSessao: true,
  atualizadoEm: true,
  conteudoCifrado: true,
} as const;

const SELECAO = {
  id: true,
  clinicaId: true,
  psicologoId: true,
  tipo: true,
  textoCifrado: true,
  dataAlvo: true,
  estado: true,
  concluidoEm: true,
  criadoEm: true,
} as const;

// Escrita do PSICOLOGO (autenticado, runComoUsuario, auditoria na mesma transacao). UNICO
// lugar que cifra/decifra pendencia: nunca loga o texto (nem em excecao) — so o tipo do erro.
// Clinica e psicologo SEMPRE do token, nunca do corpo. Texto imutavel depois do INSERT: o
// banco so da UPDATE em (estado, concluidoEm) — refazer erro de digitação = novo item.
@Injectable()
export class FichaService {
  private readonly logger = new Logger(FichaService.name);

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly cripto: CriptografiaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async criar(
    user: UsuarioAutenticado,
    pacienteId: string,
    dto: CriarPendenciaDto,
  ): Promise<{ id: string; tipo: string; estado: 'ABERTO' }> {
    // Janela POR DIA (UTC): hoje - 2 anos ate hoje + 2 anos. O 400 e fixo ("Data invalida"),
    // nao ecoa a data nem o texto, e nenhuma cifragem/INSERT acontece antes de passar.
    const agora = relogio.agora();
    let alvoDia: number | null = null;
    if (dto.dataAlvo) {
      alvoDia = diaDe(new Date(dto.dataAlvo));
      const doisAnosAtras = Date.UTC(
        agora.getUTCFullYear() - 2,
        agora.getUTCMonth(),
        agora.getUTCDate(),
      );
      const doisAnosFrente = Date.UTC(
        agora.getUTCFullYear() + 2,
        agora.getUTCMonth(),
        agora.getUTCDate(),
      );
      if (alvoDia < doisAnosAtras || alvoDia > doisAnosFrente) {
        throw new BadRequestException(DATA_INVALIDA);
      }
    }
    // Id no app, antes do INSERT: ele entra no AAD (mesmo caminho de Documento/Passaporte).
    const id = randomUUID();
    const textoCifrado = this.cripto.cifrar(
      user.clinicaId,
      dto.texto,
      aadDe('Pendencia', 'textoCifrado', id, user.psicologoId),
    );
    return this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      const criada = await tx.pendencia.create({
        data: {
          id,
          ...this.dono(user),
          pacienteId,
          tipo: dto.tipo,
          textoCifrado,
          // Meia-noite UTC: o dia, nao o instante (mesma regua de Retornos).
          dataAlvo: alvoDia === null ? null : new Date(alvoDia),
        },
        select: { id: true, tipo: true },
      });
      await this.auditoria.registrar(
        tx,
        user,
        'CRIOU_PENDENCIA',
        'Pendencias',
        id,
      );
      return { id: criada.id, tipo: criada.tipo, estado: 'ABERTO' as const };
    });
  }

  async concluir(
    user: UsuarioAutenticado,
    pacienteId: string,
    id: string,
  ): Promise<{ id: string; estado: 'CONCLUIDO'; concluidoEm: string }> {
    const agora = relogio.agora();
    return this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      // UPDATE condicional pelo dono, paciente E estado='ABERTO': 0 linhas (inexistente, de
      // colega ou ja concluida) = o MESMO 404, sem oraculo. O estado no WHERE tambem impede
      // sobrescrever o concluidoEm historico (a trigger do banco fecha o resto).
      const r = await tx.pendencia.updateMany({
        where: { ...this.dono(user), id, pacienteId, estado: 'ABERTO' },
        data: { estado: 'CONCLUIDO', concluidoEm: agora },
      });
      if (r.count !== 1) throw new NotFoundException(PENDENCIA_NAO_ENCONTRADA);
      await this.auditoria.registrar(
        tx,
        user,
        'CONCLUIU_PENDENCIA',
        'Pendencias',
        id,
      );
      return {
        id,
        estado: 'CONCLUIDO' as const,
        concluidoEm: agora.toISOString(),
      };
    });
  }

  // Lista da ficha (GET /pacientes/:pacienteId/pendencias). ABERTAS: so abertas (dataAlvo asc
  // NULLS LAST, criadoEm asc). CONCLUIDAS: concluidoEm desc. TODAS: abertas primeiro e
  // concluidas completam o teto de 100 (com abertas no teto, concluidas nem sao lidas).
  // Leitura simples SEM auditoria (igual a lista de passaportes da ficha). O decifrado e por
  // linha, com o AAD da PROPRIA linha: qualquer troca de cifrado entre linhas falha fechado
  // (500 generico), nunca texto errado ou parcial.
  async listar(
    user: UsuarioAutenticado,
    pacienteId: string,
    filtro: FiltroPendencia = 'ABERTAS',
  ): Promise<
    {
      id: string;
      tipo: string;
      texto: string;
      dataAlvo: string | null;
      estado: string;
      concluidoEm: string | null;
      criadoEm: string;
    }[]
  > {
    const linhas = await this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      const abertas =
        filtro === 'CONCLUIDAS'
          ? []
          : await this.abertasDoTx(tx, user, pacienteId, TETO_LISTA);
      if (filtro === 'ABERTAS') return abertas;
      const restantes = TETO_LISTA - abertas.length;
      const concluidas =
        restantes > 0
          ? await tx.pendencia.findMany({
              where: { ...this.dono(user), pacienteId, estado: 'CONCLUIDO' },
              orderBy: { concluidoEm: 'desc' },
              take: restantes,
              select: SELECAO,
            })
          : [];
      return [...abertas, ...concluidas];
    });
    return linhas.map((l) => ({
      id: l.id,
      tipo: l.tipo,
      texto: this.textoDe(l),
      dataAlvo: l.dataAlvo ? l.dataAlvo.toISOString() : null,
      estado: l.estado,
      concluidoEm: l.concluidoEm ? l.concluidoEm.toISOString() : null,
      criadoEm: l.criadoEm.toISOString(),
    }));
  }

  // Cartão "à vista" da ficha (spec 5): ultimaEvolucao = Documento EVOLUCAO APROVADO mais
  // recente do par psicologo+paciente (dataSessao desc NULLS LAST, empate atualizadoEm desc,
  // take 1 — RASCUNHO e ANAMNESE ficam FORA do WHERE) + as 50 primeiras abertas (mesmo
  // WHERE/ordem do listar, teto proprio). As DUAS consultas vivem na MESMA transacao
  // (runComoUsuario nao aninha — TenantPrismaService): snapshot coerente, exigirPaciente uma
  // vez (anonimizado = 404 antes de qualquer leitura). Decifragem no MESMO caminho de
  // Documento (DocumentosService.criar/completo): AAD Documento|conteudoCifrado|id|psicologoId
  // da propria linha, fail-closed (500 generico, so o tipo no log). SEM auditoria: leitura
  // simples, como a lista de passaportes da ficha.
  async panorama(
    user: UsuarioAutenticado,
    pacienteId: string,
  ): Promise<{
    ultimaEvolucao: {
      id: string;
      dataSessao: string | null;
      trecho: string;
      atualizadoEm: string;
    } | null;
    pendenciasAbertas: {
      id: string;
      tipo: string;
      texto: string;
      dataAlvo: string | null;
      criadoEm: string;
    }[];
  }> {
    const { evolucao, abertas } = await this.tenant.runComoUsuario(
      user,
      async (tx) => {
        await this.exigirPaciente(tx, user, pacienteId);
        const evo = await tx.documento.findFirst({
          where: {
            ...this.dono(user),
            pacienteId,
            tipo: 'EVOLUCAO',
            status: 'APROVADO',
          },
          orderBy: [
            { dataSessao: { sort: 'desc', nulls: 'last' } },
            { atualizadoEm: 'desc' },
          ],
          take: 1,
          select: SELECAO_EVO,
        });
        const abertas = await this.abertasDoTx(
          tx,
          user,
          pacienteId,
          TETO_PANORAMA,
        );
        return { evolucao: evo, abertas };
      },
    );
    return {
      ultimaEvolucao: evolucao
        ? {
            id: evolucao.id,
            dataSessao: dia(evolucao.dataSessao),
            trecho: cortarPorPalavra(this.textoDeEvolucao(evolucao)),
            atualizadoEm: evolucao.atualizadoEm.toISOString(),
          }
        : null,
      // 5 chaves do contrato do panorama (sem estado/concluidoEm: so ha ABERTAS aqui).
      pendenciasAbertas: abertas.map((l) => ({
        id: l.id,
        tipo: l.tipo,
        texto: this.textoDe(l),
        dataAlvo: l.dataAlvo ? l.dataAlvo.toISOString() : null,
        criadoEm: l.criadoEm.toISOString(),
      })),
    };
  }

  // Abertas do par na MESMA forma da spec 5 (WHERE dono+ABERTO, dataAlvo asc NULLS LAST,
  // criadoEm asc), com teto por chamada: listar 100, panorama 50. Compartilhado de proposito
  // — o panorama mostra EXATAMENTE o topo da lista da ficha.
  private abertasDoTx(
    tx: Prisma.TransactionClient,
    user: Dono,
    pacienteId: string,
    teto: number,
  ): Promise<LinhaPendencia[]> {
    return tx.pendencia.findMany({
      where: { ...this.dono(user), pacienteId, estado: 'ABERTO' },
      orderBy: [
        { dataAlvo: { sort: 'asc', nulls: 'last' } },
        { criadoEm: 'asc' },
      ],
      take: teto,
      select: SELECAO,
    });
  }

  // Texto decifrado da evolucao (AAD = Documento|conteudoCifrado|id|psicologoId DA LINHA — o
  // MESMO de DocumentosService.criar/completo, entrada por entrada da escrita). Falha = 500
  // generico, so o tipo no log: nunca trecho errado ou parcial (fail-closed da spec 5/6).
  private textoDeEvolucao(l: LinhaEvolucao): string {
    try {
      return this.cripto.decifrar(
        l.clinicaId,
        l.conteudoCifrado,
        aadDe('Documento', 'conteudoCifrado', l.id, l.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar evolucao: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  // Texto decifrado de uma linha (AAD = Pendencia|textoCifrado|id|psicologoId DA LINHA).
  // Falha = 500 generico, so o tipo no log (fail-closed da spec 5/6).
  private textoDe(l: LinhaPendencia): string {
    try {
      return this.cripto.decifrar(
        l.clinicaId,
        l.textoCifrado,
        aadDe('Pendencia', 'textoCifrado', l.id, l.psicologoId),
      );
    } catch (e) {
      this.logger.error(`falha ao decifrar pendencia: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
  }

  private dono(user: Dono) {
    return { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
  }

  // Copia fiel do exigirPaciente de Retornos/Pacientes: mesmo corpo 404, excluido conta como
  // inexistente.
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
