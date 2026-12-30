import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import type { RegistrarEscalaDto } from './escalas.dto';

// Escalas Clinicas (item 83): este arquivo e a UNICA fonte da pontuacao. As faixas vem da
// spec §5 e total/faixa/alerta sao SEMPRE recalculados das respostas na leitura — nada disso
// existe em coluna, entao nada pode dessincronizar. Task 3 (listar/grafico) consome as
// constantes e funcoes puras exportadas daqui.
export const ESCALAS = {
  PHQ9: {
    itens: 9,
    totalMax: 27,
    // Item 9 (nono, indice 8) pergunta de pensamentos de morte/autolesao.
    autolesaoItemIndice: 8,
    faixas: [
      [4, 'MINIMO'],
      [9, 'LEVE'],
      [14, 'MODERADO'],
      [19, 'MODERADAMENTE_GRAVE'],
      [27, 'GRAVE'],
    ],
  },
  GAD7: {
    itens: 7,
    totalMax: 21,
    faixas: [
      [4, 'LEVE'],
      [9, 'MODERADO'],
      [14, 'MODERADAMENTE_GRAVE'],
      [21, 'GRAVE'],
    ],
  },
} as const;

export type InstrumentoEscala = keyof typeof ESCALAS;
export type FaixaEscala = (typeof ESCALAS)['PHQ9']['faixas'][number][1];

const INSTRUMENTOS = Object.keys(ESCALAS) as InstrumentoEscala[];

// Corpo 404 fixo (spec 6): registro inexistente, de colega OU ja invalidada saem IGUAIS — a
// UPDATE condicional por estado='VIGENTE' nao deixa oraculo de "ja estava invalidada".
const ESCALA_NAO_ENCONTRADA = 'Aplicacao de escala nao encontrada';
// Nao-eco deliberado (molde ficha): paciente inexistente/alheio/anonimizado = o MESMO corpo
// das rotas de pacientes. Mensagens 400 sao fixas e nunca listam nem ecocam respostas.
const PACIENTE_NAO_ENCONTRADO = 'Paciente nao encontrado';
const INSTRUMENTO_INVALIDO = 'Instrumento invalido';
const RESPOSTAS_INVALIDAS = 'Respostas invalidas';
const DATA_INVALIDA = 'Data invalida';

/** Soma a régua de Likert. Chamada só com crachá já validado (comprimento e valores):
 *  tamanho errado aqui seria bug de programação, não entrada de usuário. */
export function calcularTotal(respostas: number[]): number {
  return respostas.reduce((soma, v) => soma + v, 0);
}

/** Primeira faixa cujo teto alcança o total. Total fora de [0, totalMax] lanca: erro de
 *  programacao (a validacao de entrada barrou as ruins antes). */
export function faixaDe(
  instrumento: InstrumentoEscala,
  total: number,
): FaixaEscala {
  const { totalMax, faixas } = ESCALAS[instrumento];
  if (!Number.isInteger(total) || total < 0 || total > totalMax) {
    throw new Error(`total ${total} fora do intervalo de ${instrumento}`);
  }
  const faixa = faixas.find(([ate]) => total <= ate);
  return faixa![1]; // ultimo teto = totalMax: com total valido sempre acha
}

/** Autolesao so existe no PHQ-9 (item 9, indice 8, > 0). GAD-7 nao tem a pergunta: false. */
export function alertaDe(
  instrumento: InstrumentoEscala,
  respostas: number[],
): boolean {
  return (
    instrumento === 'PHQ9' && respostas[ESCALAS.PHQ9.autolesaoItemIndice] > 0
  );
}

type Dono = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

// Resposta do registro (spec 6): metadados + pontuacao recalculada. NUNCA as respostas.
export interface EscalaRegistrada {
  id: string;
  instrumento: InstrumentoEscala;
  aplicadaEm: string;
  total: number;
  severidade: FaixaEscala;
  alertaAutolesao: boolean;
  estado: 'VIGENTE';
}

// Ponto da serie do grafico da ficha (spec §6): exatamente estas 9 chaves — metadados +
// pontuacao RECALCADA das respostas decifradas. As respostas cruas nunca saem daqui.
export interface EscalaNaSerie {
  id: string;
  instrumento: InstrumentoEscala;
  aplicadaEm: string;
  total: number;
  severidade: FaixaEscala;
  alertaAutolesao: boolean;
  estado: 'VIGENTE' | 'INVALIDADA';
  invalidadoEm: string | null;
  criadoEm: string;
}

// Teto da serie: o que cabe no grafico, nao paginacao (sem paginacao na spec §6). O corte
// e na ponta antiga — ver serie(). Mesma razao do TETO_LISTA da Ficha.
const TETO_SERIE = 100;

// Data pura AAAA-MM-DD no formato da ficha (mesmo helper de FichaService): o grafico nao
// pode receber padrao diferente do resto do prontuario. aplicadaEm/criadoEm nunca sao null;
// so invalidadoEm usa a variante que devolve null (linha VIGENTE).
const dia = (d: Date) => d.toISOString().slice(0, 10);
const diaOuNull = (d: Date | null) => (d ? dia(d) : null);

// Escrita do PSICOLOGO (autenticado, runComoUsuario, auditoria na mesma transacao). UNICO
// lugar que cifra escala: as respostas cifram numa coluna unica com AAD amarrado ao id (nascido
// no app) e ao dono; clinica e psicologo SEMPRE do token. Sem @PermiteSenhaProvisoria nas rotas.
@Injectable()
export class EscalasService {
  private readonly logger = new Logger(EscalasService.name);

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly cripto: CriptografiaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async registrar(
    user: UsuarioAutenticado,
    pacienteId: string,
    dto: RegistrarEscalaDto,
  ): Promise<EscalaRegistrada> {
    // Validacao completa ANTES de qualquer cifragem ou INSERT (o DTO ja barrou formato e
    // 0-3; aqui o comprimento POR instrumento e a janela POR dia, com o relogio do app —
    // mesmo molde da dataAlvo da Ficha). Mensagens fixas, sem eco.
    const instrumento = this.exigirInstrumento(dto?.instrumento);
    const respostas = this.exigirRespostas(dto?.respostas, instrumento);
    const aplicadaEm = this.exigirAplicadaEm(dto?.aplicadaEm);

    const total = calcularTotal(respostas);
    // Id no app, antes do INSERT: ele entra no AAD (mesmo caminho de Pendencia/Documento).
    const id = randomUUID();
    const conteudoCifrado = this.cripto.cifrar(
      user.clinicaId,
      // UNICO conteudo da linha: o cracha de respostas. Total/faixa/alerta ficam fora de
      // proposito — derivados, recalculaveis, gravar seria criar segunda verdade.
      JSON.stringify({ respostas }),
      aadDe('EscalaAplicacao', 'conteudoCifrado', id, user.psicologoId),
    );

    return this.tenant.runComoUsuario(user, async (tx) => {
      await this.exigirPaciente(tx, user, pacienteId);
      await tx.escalaAplicacao.create({
        data: {
          id,
          clinicaId: user.clinicaId,
          psicologoId: user.psicologoId,
          pacienteId,
          instrumento,
          // Meia-noite UTC: o dia, nao o instante (mesma regua de Retornos/Ficha).
          aplicadaEm: new Date(`${aplicadaEm}T00:00:00.000Z`),
          conteudoCifrado,
          // Explcito embora a policy s nasca VIGENTE: a coluna tem default e o INSERT
          // garantido pela policy exige VIGENTE — escrever a constante fecha a duvida.
          estado: 'VIGENTE',
        },
      });
      await this.auditoria.registrar(
        tx,
        user,
        'REGISTROU_ESCALA',
        'Escalas',
        id,
      );
      return {
        id,
        instrumento,
        aplicadaEm,
        total,
        severidade: faixaDe(instrumento, total),
        alertaAutolesao: alertaDe(instrumento, respostas),
        estado: 'VIGENTE' as const,
      };
    });
  }

  /**
   * Invalida: NUNCA apaga linha nem escreve em invalidada — UPDATE condicional pelo dono,
   * paciente E estado='VIGENTE' (molde Ficha.concluir). 0 linhas (inexistente, de colega ou
   * ja invalidada) = o MESMO 404, sem oraculo; a trigger do banco revalida a transicao por
   * baixo de tudo.
   */
  async invalidar(
    user: UsuarioAutenticado,
    pacienteId: string,
    id: string,
  ): Promise<{ id: string; estado: 'INVALIDADA'; invalidadoEm: string }> {
    const agora = relogio.agora();
    return this.tenant.runComoUsuario(user, async (tx) => {
      // Molde Ficha.concluir: dono do paciente primeiro (paciente alheio = o MESMO 404 das
      // rotas de pacientes); so depois o UPDATE condicional, que fecha o 3-way da escala.
      await this.exigirPaciente(tx, user, pacienteId);
      const r = await tx.escalaAplicacao.updateMany({
        where: { ...this.dono(user), id, pacienteId, estado: 'VIGENTE' },
        data: { estado: 'INVALIDADA', invalidadoEm: agora },
      });
      if (r.count !== 1) throw new NotFoundException(ESCALA_NAO_ENCONTRADA);
      await this.auditoria.registrar(
        tx,
        user,
        'INVALIDOU_ESCALA',
        'Escalas',
        id,
      );
      return {
        id,
        estado: 'INVALIDADA' as const,
        invalidadoEm: agora.toISOString(),
      };
    });
  }

  /**
   * GET /pacientes/:pacienteId/escalas — a serie cronologica do grafico da ficha (spec §6).
   * Leitura: sem auditoria, sem @PermiteSenhaProvisoria (guarda a 403 antes de chegar aqui).
   * As INVALIDADAS continuam dentro — invalidar nao apaga, e o grafico precisa da historia
   * com o estado visivel. O corte do teto e na ponta ANTIGA: pede as mais RECENTES ao banco
   * (orderBy desc + take) e inverte para cronologica no fim — order asc + slice cortaria a
   * mais nova, o oposto do que o grafico quer. Empate em aplicadaEm (tudo e meia-noite UTC)
   * sai por criadoEm: no pedido desc, o invertido final fica em criadoEm asc.
   */
  async serie(
    user: UsuarioAutenticado,
    pacienteId: string,
    instrumento: InstrumentoEscala | 'TODOS' = 'TODOS',
  ): Promise<EscalaNaSerie[]> {
    return this.tenant.runComoUsuario(user, async (tx) => {
      // Paciente alheio/anonimizado cai antes de qualquer leitura: o MESMO 404 das outras.
      await this.exigirPaciente(tx, user, pacienteId);
      const linhas = await tx.escalaAplicacao.findMany({
        where: {
          clinicaId: user.clinicaId,
          pacienteId,
          ...(instrumento === 'TODOS' ? {} : { instrumento }),
        },
        orderBy: [{ aplicadaEm: 'desc' }, { criadoEm: 'desc' }],
        take: TETO_SERIE,
      });
      // Mais recente primeiro → vira cronologica no fim do map (todas as linhas saem do
      // MESMO processo de decifrar; nao ha caminho que devolva serie parcial).
      return linhas.map((l) => this.pontoDaSerie(user, l)).reverse();
    });
  }

  // Um ponto do grafico: NUNCA as colunas cruas. O total/faixa/alerta sao SEMPRE recalculados
  // das respostas decifradas (a linha cifrada e a unica fonte — spec §5); as datas saem no
  // formato AAAA-MM-DD da ficha. Linha que nao abre (tag trocada, AAD alheio) derruba a serie
  // inteira com 500 generico — serie truncada parecendo completa e pior que erro (fail-closed
  // da spec §7). O log so registra o nome do erro: nada de dado clinico no log nem no corpo.
  private pontoDaSerie(
    user: UsuarioAutenticado,
    l: {
      id: string;
      instrumento: unknown;
      aplicadaEm: Date;
      estado: unknown;
      invalidadoEm: Date | null;
      criadoEm: Date;
      psicologoId: string;
      conteudoCifrado: string;
    },
  ): EscalaNaSerie {
    let respostas: number[];
    let instrumento: InstrumentoEscala;
    try {
      const aberto = JSON.parse(
        this.cripto.decifrar(
          user.clinicaId,
          l.conteudoCifrado,
          // AAD com o id e o psicologo DA LINHA (mesmo par do cifrar no registrar)
          aadDe('EscalaAplicacao', 'conteudoCifrado', l.id, l.psicologoId),
        ),
      ) as { respostas?: unknown };
      instrumento = this.exigirInstrumento(l.instrumento);
      respostas = this.exigirRespostas(aberto.respostas, instrumento);
    } catch (e) {
      this.logger.error(`falha ao decifrar escala: ${(e as Error).name}`);
      throw new InternalServerErrorException();
    }
    const total = calcularTotal(respostas);
    return {
      id: l.id,
      instrumento,
      aplicadaEm: dia(l.aplicadaEm),
      total,
      severidade: faixaDe(instrumento, total),
      alertaAutolesao: alertaDe(instrumento, respostas),
      estado: l.estado as 'VIGENTE' | 'INVALIDADA',
      invalidadoEm: diaOuNull(l.invalidadoEm),
      criadoEm: dia(l.criadoEm),
    };
  }

  private dono(user: Dono) {
    return { clinicaId: user.clinicaId, psicologoId: user.psicologoId };
  }

  // Copia fiel do exigirPaciente de Ficha/Retornos: mesmo corpo 404, excluido conta como
  // inexistente. Chamado nas DUAS rotas (molde Ficha.concluir): paciente alheio cai aqui;
  // o 3-way da escala (inexistente/de colega/ja invalidada) e fechado pelo WHERE do updateMany.
  private async exigirPaciente(
    tx: Prisma.TransactionClient,
    user: Dono,
    pacienteId: string,
  ) {
    const p = await tx.paciente.findFirst({
      where: { id: pacienteId, ...this.dono(user), excluidoEm: null },
      select: { id: true },
    });
    if (!p) throw new NotFoundException(PACIENTE_NAO_ENCONTRADO);
  }

  private exigirInstrumento(instrumento: unknown): InstrumentoEscala {
    if (
      typeof instrumento !== 'string' ||
      !INSTRUMENTOS.includes(instrumento as InstrumentoEscala)
    ) {
      throw new BadRequestException(INSTRUMENTO_INVALIDO);
    }
    return instrumento as InstrumentoEscala;
  }

  // Crachah inteiro revalidado: comprimento EXATO do instrumento e cada nota inteira em
  // {0,1,2,3}. Nenhum valor — nem cifrado — entra sem isso. A mensagem e fixa: nunca ecoa
  // as respostas recebidas.
  private exigirRespostas(
    respostas: unknown,
    instrumento: InstrumentoEscala,
  ): number[] {
    const { itens } = ESCALAS[instrumento];
    if (
      !Array.isArray(respostas) ||
      respostas.length !== itens ||
      !respostas.every(
        (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3,
      )
    ) {
      throw new BadRequestException(RESPOSTAS_INVALIDAS);
    }
    return respostas as number[];
  }

  // Data pura AAAA-MM-DD em [hoje-2anos, hoje], POR DIA e com bordos inclusos (setFullYear:
  // calendario, nao 730 dias; a spec §7 pede testes sem depender de ano bissexto). O 400 e
  // fixo, nao ecoa a data recebida.
  private exigirAplicadaEm(aplicadaEm: unknown): string {
    if (
      typeof aplicadaEm !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(aplicadaEm)
    ) {
      throw new BadRequestException(DATA_INVALIDA);
    }
    const dia = Date.parse(`${aplicadaEm}T00:00:00.000Z`);
    if (Number.isNaN(dia)) throw new BadRequestException(DATA_INVALIDA);
    // Round-trip no calendario: Date.parse aceita dia estourado ('2026-02-30' vira 2 de
    // marco) — so passa a data que volta igual, ou seja, que existe no calendario.
    if (new Date(dia).toISOString().slice(0, 10) !== aplicadaEm) {
      throw new BadRequestException(DATA_INVALIDA);
    }
    const agora = relogio.agora();
    const hoje = Date.UTC(
      agora.getUTCFullYear(),
      agora.getUTCMonth(),
      agora.getUTCDate(),
    );
    const limite = Date.UTC(
      agora.getUTCFullYear() - 2,
      agora.getUTCMonth(),
      agora.getUTCDate(),
    );
    if (dia > hoje || dia < limite)
      throw new BadRequestException(DATA_INVALIDA);
    return aplicadaEm;
  }
}
