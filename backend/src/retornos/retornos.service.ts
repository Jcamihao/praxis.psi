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
import { PacientesService } from '../pacientes/pacientes.service';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';

type Dono = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

// Linha da query da lista (mesma forma documentada no unit). `diasSemSessao` sai do SQL como
// subtracao de DATAS (o dia UTC do relogio, passado como parametro), nao de instantes.
type LinhaRetorno = {
  pacienteId: string;
  nomeCifrado: string;
  clinicaId: string;
  psicologoId: string;
  ultimaSessao: Date | null;
  diasSemSessao: number | null;
  faltas30d: number;
};
type Motivo = 'SEM_SESSAO' | 'FALTAS' | 'AMBOS';

// Textos FIXOS (spec 5): nome e contagem de dias apenas. Nada clinico, nenhum canal prescrito.
const MSG_SESSAO = (nome: string, dias: number) =>
  `Oi, ${nome}! Faz ${dias} dias desde a nossa última conversa. Se fizer sentido a gente retomar, é só me responder e a gente marca um horário.`;
const MSG_FALTAS = (nome: string) =>
  `Oi, ${nome}! Notei que as duas últimas sessões não deram certo. Se ainda quiser retomar, me diga um horário que funciona para você.`;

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
    // Unico caminho de decifragem de nome (o mesmo da lista de pacientes).
    private readonly pacientes: PacientesService,
  ) {}

  // Lista de retornos a vencer (GET /retornos-a-vencer). UMA query com CTEs, dentro de
  // runComoUsuario (o RLS ja filtra pelo psicologo; o filtro por dono no WHERE e defesa em
  // profundidade). `hoje` e o DIA UTC do relogio do app, passado como bind — nunca o now() do
  // banco (o fuso do Postgres pode ser outro, e o unit congela este relogio). Bordos de
  // semantica OPOSTA por decisao de design: SEM_SESSAO exige `> retornoDias` (30 exatos NAO
  // entra); FALTAS conta `FALTOU` com `inicio::date >= hoje::date - 30` (o 30o dia exato
  // CONTA, o 31o nao). Teto de 200 no LIMIT: so esses nomes sao decifrados. Leitura simples
  // sem auditoria (spec 7). O retorno nao expoe clinicaId/psicologoId nem o cifrado.
  async listar(user: UsuarioAutenticado) {
    const hoje = new Date(diaDe(relogio.agora())); // meia-noite UTC: o dia, nao o instante
    const { retornoDias, linhas } = await this.tenant.runComoUsuario(
      user,
      async (tx) => {
        // O prazo e da propria linha do psicologo, lido na MESMA transacao da lista.
        const psi = await tx.psicologo.findFirst({
          where: { id: user.psicologoId, clinicaId: user.clinicaId },
          select: { retornoDias: true },
        });
        if (!psi) throw new NotFoundException(PSICOLOGO_NAO_ENCONTRADO);
        const linhas = await tx.$queryRaw<LinhaRetorno[]>`
          WITH ultima_sessao AS (
            SELECT s."pacienteId", MAX(s."quando") AS "ultima"
              FROM (
                SELECT c."pacienteId", c."inicio" AS "quando"
                  FROM "Compromisso" c
                 WHERE c."clinicaId" = ${user.clinicaId}
                   AND c."psicologoId" = ${user.psicologoId}
                   AND c."estado" = 'REALIZADO'
                UNION ALL
                SELECT m."pacienteId", m."realizadaEm"
                  FROM "SessaoManual" m
                 WHERE m."clinicaId" = ${user.clinicaId}
                   AND m."psicologoId" = ${user.psicologoId}
              ) s
             GROUP BY s."pacienteId"
          ),
          faltas AS (
            SELECT c."pacienteId", COUNT(*)::int AS "faltas30d"
              FROM "Compromisso" c
             WHERE c."clinicaId" = ${user.clinicaId}
               AND c."psicologoId" = ${user.psicologoId}
               AND c."estado" = 'FALTOU'
               AND c."inicio"::date >= ${hoje}::date - 30
             GROUP BY c."pacienteId"
          )
          SELECT p."id" AS "pacienteId",
                 p."nomeCifrado",
                 p."clinicaId",
                 p."psicologoId",
                 u."ultima" AS "ultimaSessao",
                 (${hoje}::date - u."ultima"::date) AS "diasSemSessao",
                 COALESCE(f."faltas30d", 0) AS "faltas30d"
            FROM "Paciente" p
            LEFT JOIN ultima_sessao u ON u."pacienteId" = p."id"
            LEFT JOIN faltas f ON f."pacienteId" = p."id"
           WHERE p."clinicaId" = ${user.clinicaId}
             AND p."psicologoId" = ${user.psicologoId}
             AND p."excluidoEm" IS NULL
             AND (
                  (u."ultima" IS NOT NULL AND
                   (${hoje}::date - u."ultima"::date) > ${psi.retornoDias})
                  OR COALESCE(f."faltas30d", 0) >= 2
                )
           ORDER BY "diasSemSessao" DESC NULLS LAST, "faltas30d" DESC
           LIMIT 200`;
        return { retornoDias: psi.retornoDias, linhas };
      },
    );
    const itens: Array<{
      pacienteId: string;
      nome: string;
      ultimaSessaoEm: string | null;
      diasSemSessao: number | null;
      faltas30d: number;
      motivo: Motivo;
      mensagemPronta: string;
    }> = [];
    for (const l of linhas) {
      // O SQL ja filtrou; o recheck pelo MESMO dia devolvido compoe o motivo sem deixar a
      // mensagem dizer mais do que a regra permite (defesa em profundidade, nunca oraculo).
      // SEM_SESSAO exige as DUAS partes da regra: existir sessao e o dia passar do prazo
      // (linha incoerente — dias sem sessao — cai aqui, nao ganha mensagem).
      const vencida =
        l.ultimaSessao !== null &&
        l.diasSemSessao !== null &&
        l.diasSemSessao > retornoDias;
      const comFaltas = l.faltas30d >= 2;
      const motivo: Motivo | null =
        vencida && comFaltas
          ? 'AMBOS'
          : vencida
            ? 'SEM_SESSAO'
            : comFaltas
              ? 'FALTAS'
              : null;
      if (!motivo) continue;
      // Decifra so o nome dos itens devolvidos (max 200), pelo MESMO caminho da lista de
      // pacientes (nomeDe usa o AAD da propria linha; falha = 500 generico, nunca parcial).
      const nome = this.pacientes.nomeDe({
        id: l.pacienteId,
        clinicaId: l.clinicaId,
        psicologoId: l.psicologoId,
        nomeCifrado: l.nomeCifrado,
      });
      itens.push({
        pacienteId: l.pacienteId,
        nome,
        ultimaSessaoEm: l.ultimaSessao ? l.ultimaSessao.toISOString() : null,
        diasSemSessao: l.diasSemSessao,
        faltas30d: l.faltas30d,
        motivo,
        mensagemPronta:
          motivo === 'FALTAS'
            ? MSG_FALTAS(nome)
            : MSG_SESSAO(nome, l.diasSemSessao as number),
      });
    }
    return { retornoDias, itens };
  }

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
