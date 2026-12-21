import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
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
import { urlBaseApp } from './constantes-email';
import { interpretarCorpo } from './corpo-email';
import { renderizarEmail } from './layout-email';
import { mascaraEmail } from './mascara';
import {
  CODIGO_TRANSPORTE_DESLIGADO,
  ErroEnvio,
  ErroEnvioFatal,
  ErroTransporteDesligado,
  TRANSPORTE_EMAIL,
  type TransporteEmail,
} from './transporte';

// Outbox de e-mail. Regras deste service:
// - Conteudo cifrado por linha (AAD canonico). A API so expoe a mascara; nenhuma rota le o corpo.
// - Rede (Resend) SEMPRE fora de transacao: tx curta cria e audita, rede, tx curta grava o estado.
// - Sem chave no ambiente nada quebra: a linha volta para FILA e o reenvio recupera depois.
// - Nada de paciente ou dado clinico em assunto/corpo: o destinatario e sempre equipe da clinica.
// - ultimoErro guarda so um codigo fixo ("resend <status>"), nunca corpo de resposta nem e-mail.
export type EstadoMensagem = 'FILA' | 'ENVIADA' | 'FALHA';

export type OrigemMensageria =
  | 'TESTE'
  | 'RECUPERAR_SENHA'
  | 'CONFIRMAR_EMAIL'
  | 'CONVITE_EQUIPE'
  | 'AVISO_LOGIN'
  | 'CODIGO_ACESSO';

export type Autor = Pick<UsuarioAutenticado, 'clinicaId' | 'psicologoId'>;

export type NovaMensagem = {
  origem: OrigemMensageria;
  destinatario: string;
  assunto: string;
  corpo: string;
  referenciaId?: string;
  diaChave?: string;
  aguardar?: boolean;
};

export type ResultadoEncaminhamento = { id: string; estado: EstadoMensagem };

export type ResultadoDreno = {
  enviadas: number;
  falhas: number;
  puladas: number;
};

export type MensagemPublica = {
  id: string;
  origem: string;
  destinatarioMascara: string;
  estado: string;
  tentativas: number;
  ultimoErro: string | null;
  criadoEm: string;
  enviadoEm: string | null;
};

type Conteudo = { destinatario: string; assunto: string; texto: string };

export const MAX_TENTATIVAS = 5;
const LIMITE_LISTA = 200;
const LIMITE_DRENO = 20;
const ERRO_GENERICO = 'erro no transporte';

const ASSUNTO_TESTE = 'Teste de envio: praxis.psi';
const CORPO_TESTE = [
  '# Tudo certo com o envio',
  'Olá!',
  'Se você leu esta mensagem, o envio de e-mails do praxis.psi está funcionando.',
  '> Este é só um teste. Nenhuma ação é necessária.',
].join('\n\n');

@Injectable()
export class MensagensService {
  private readonly log = new Logger(MensagensService.name);

  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly criptografia: CriptografiaService,
    @Inject(TRANSPORTE_EMAIL) private readonly transporte: TransporteEmail,
  ) {}

  async encaminhar(
    autor: Autor,
    msg: NovaMensagem,
  ): Promise<ResultadoEncaminhamento> {
    const criada = await this.criarOuReutilizar(autor, msg);
    if (criada.reutilizada) return { id: criada.id, estado: criada.estado };
    const conteudo: Conteudo = {
      destinatario: msg.destinatario,
      assunto: msg.assunto,
      texto: msg.corpo,
    };
    if (msg.aguardar) {
      const estado = await this.enviarEGravar(
        autor.clinicaId,
        criada.id,
        conteudo,
      );
      return { id: criada.id, estado };
    }
    setImmediate(() => {
      void this.enviarEGravar(autor.clinicaId, criada.id, conteudo).catch(
        () => undefined,
      );
    });
    return { id: criada.id, estado: 'FILA' };
  }

  // POST /mensagens/teste: e-mail para o proprio ADMIN (valida a chave sem expor nada).
  async testarEnvio(autor: Autor): Promise<ResultadoEncaminhamento> {
    const destino = await this.tenant.run(
      autor.clinicaId,
      async (tx) => {
        const psicologo = await tx.psicologo.findFirst({
          where: { id: autor.psicologoId, clinicaId: autor.clinicaId },
          select: { email: true },
        });
        if (!psicologo) throw new NotFoundException('usuario nao encontrado');
        return psicologo.email;
      },
      { psicologoId: autor.psicologoId },
    );
    return this.encaminhar(autor, {
      origem: 'TESTE',
      destinatario: destino,
      assunto: ASSUNTO_TESTE,
      corpo: CORPO_TESTE,
      aguardar: true,
    });
  }

  async drenar(autor: Autor): Promise<ResultadoDreno> {
    const pendentes = await this.tenant.run(
      autor.clinicaId,
      async (tx) => {
        await this.auditoria.registrar(tx, autor, 'REENVIOU', 'MensagemEmail');
        return tx.mensagemEmail.findMany({
          where: {
            clinicaId: autor.clinicaId,
            estado: { in: ['FILA', 'FALHA'] },
            tentativas: { lt: MAX_TENTATIVAS },
          },
          orderBy: { criadoEm: 'asc' },
          take: LIMITE_DRENO,
        });
      },
      { psicologoId: autor.psicologoId },
    );
    const saida: ResultadoDreno = { enviadas: 0, falhas: 0, puladas: 0 };
    for (const linha of pendentes) {
      const conteudo = this.decifrarLinha(autor.clinicaId, linha);
      if (!conteudo) {
        saida.falhas += 1;
        continue;
      }
      const estado = await this.enviarEGravar(
        autor.clinicaId,
        linha.id,
        conteudo,
      );
      if (estado === 'ENVIADA') saida.enviadas += 1;
      else if (estado === 'FILA') saida.puladas += 1;
      else saida.falhas += 1;
    }
    return saida;
  }

  listar(autor: Autor): Promise<MensagemPublica[]> {
    return this.tenant.run(
      autor.clinicaId,
      async (tx) => {
        await this.auditoria.registrar(tx, autor, 'LISTOU', 'MensagemEmail');
        const linhas = await tx.mensagemEmail.findMany({
          where: { clinicaId: autor.clinicaId },
          orderBy: { criadoEm: 'desc' },
          take: LIMITE_LISTA,
        });
        return linhas.map((l) => ({
          id: l.id,
          origem: l.origem,
          destinatarioMascara: l.destinatarioMascara,
          estado: l.estado,
          tentativas: l.tentativas,
          ultimoErro: l.ultimoErro,
          criadoEm: l.criadoEm.toISOString(),
          enviadoEm: l.enviadoEm ? l.enviadoEm.toISOString() : null,
        }));
      },
      { psicologoId: autor.psicologoId },
    );
  }

  // Corrida no dedupe: o indice unico parcial barra o segundo create (P2002); devolve a existente.
  private async criarOuReutilizar(autor: Autor, msg: NovaMensagem) {
    const opcoes = { psicologoId: autor.psicologoId };
    try {
      return await this.tenant.run(
        autor.clinicaId,
        (tx) => this.enfileirar(tx, autor, msg),
        opcoes,
      );
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== 'P2002') throw e;
      const existente = await this.tenant.run(
        autor.clinicaId,
        (tx) => this.buscarDuplicada(tx, autor.clinicaId, msg),
        opcoes,
      );
      if (!existente) throw e;
      return {
        id: existente.id,
        estado: estadoPublico(existente.estado),
        reutilizada: true,
      };
    }
  }

  // Linha ilegivel (AAD/chave): conta como falha e nao trava as demais; nunca loga o motivo.
  private decifrarLinha(
    clinicaId: string,
    linha: {
      id: string;
      destinatarioCifrado: string;
      assuntoCifrado: string;
      corpoCifrado: string;
    },
  ): Conteudo | null {
    const decifrar = (coluna: string, valor: string) =>
      this.criptografia.decifrar(
        clinicaId,
        valor,
        aadDe('MensagemEmail', coluna, linha.id, clinicaId),
      );
    try {
      return {
        destinatario: decifrar(
          'destinatarioCifrado',
          linha.destinatarioCifrado,
        ),
        assunto: decifrar('assuntoCifrado', linha.assuntoCifrado),
        texto: decifrar('corpoCifrado', linha.corpoCifrado),
      };
    } catch {
      return null;
    }
  }

  private async enfileirar(
    tx: Prisma.TransactionClient,
    autor: Autor,
    msg: NovaMensagem,
  ): Promise<{ id: string; estado: EstadoMensagem; reutilizada: boolean }> {
    const existente = await this.buscarDuplicada(tx, autor.clinicaId, msg);
    if (existente) {
      return {
        id: existente.id,
        estado: estadoPublico(existente.estado),
        reutilizada: true,
      };
    }
    const id = randomUUID();
    const cifrar = (coluna: string, texto: string) =>
      this.criptografia.cifrar(
        autor.clinicaId,
        texto,
        aadDe('MensagemEmail', coluna, id, autor.clinicaId),
      );
    await tx.mensagemEmail.create({
      data: {
        id,
        clinicaId: autor.clinicaId,
        origem: msg.origem,
        referenciaId: msg.referenciaId ?? null,
        diaChave: msg.diaChave ?? null,
        destinatarioCifrado: cifrar('destinatarioCifrado', msg.destinatario),
        destinatarioMascara: mascaraEmail(msg.destinatario),
        assuntoCifrado: cifrar('assuntoCifrado', msg.assunto),
        corpoCifrado: cifrar('corpoCifrado', msg.corpo),
      },
    });
    await this.auditoria.registrar(tx, autor, 'CRIOU', 'MensagemEmail', id);
    return { id, estado: 'FILA', reutilizada: false };
  }

  private async buscarDuplicada(
    tx: Prisma.TransactionClient,
    clinicaId: string,
    msg: NovaMensagem,
  ) {
    if (!msg.referenciaId || !msg.diaChave) return null;
    return tx.mensagemEmail.findFirst({
      where: {
        clinicaId,
        origem: msg.origem,
        referenciaId: msg.referenciaId,
        diaChave: msg.diaChave,
      },
      select: { id: true, estado: true },
    });
  }

  // Uma tentativa: rede fora de transacao; uma tx curta grava o estado resultante.
  private async enviarEGravar(
    clinicaId: string,
    id: string,
    conteudo: Conteudo,
  ): Promise<EstadoMensagem> {
    const falha = await this.tentarEnviar(conteudo);
    const [estado, dados] = this.estadoAposTentativa(falha);
    await this.tenant.run(clinicaId, (tx) =>
      tx.mensagemEmail.update({
        where: { id_clinicaId: { id, clinicaId } },
        data: dados,
        select: { id: true },
      }),
    );
    return estado;
  }

  private async tentarEnviar(conteudo: Conteudo): Promise<unknown> {
    try {
      // Assunto em uma linha so: CR/LF nunca chegam ao cabecalho do e-mail.
      const assunto = conteudo.assunto.replace(/[\r\n]+/g, ' ').trim();
      await this.transporte.enviar({
        para: conteudo.destinatario,
        assunto,
        ...this.montarCorpo(assunto, conteudo.texto),
      });
      return null;
    } catch (e) {
      return e;
    }
  }

  private estadoAposTentativa(
    falha: unknown,
  ): [EstadoMensagem, Prisma.MensagemEmailUpdateInput] {
    if (!falha) {
      return [
        'ENVIADA',
        { estado: 'ENVIADA', enviadoEm: relogio.agora(), ultimoErro: null },
      ];
    }
    if (falha instanceof ErroTransporteDesligado) {
      return [
        'FILA',
        { estado: 'FILA', ultimoErro: CODIGO_TRANSPORTE_DESLIGADO },
      ];
    }
    const fatal = falha instanceof ErroEnvioFatal;
    return [
      'FALHA',
      {
        estado: 'FALHA',
        tentativas: fatal ? MAX_TENTATIVAS : { increment: 1 },
        ultimoErro: falha instanceof ErroEnvio ? falha.codigo : ERRO_GENERICO,
      },
    ];
  }

  // Falha de renderizacao nunca derruba o envio (cai para o texto guardado) e nunca loga o motivo:
  // a causa pode carregar a URL do botao.
  private montarCorpo(
    assunto: string,
    corpo: string,
  ): { texto: string; html?: string } {
    try {
      return renderizarEmail(interpretarCorpo(corpo, assunto, urlBaseApp()));
    } catch {
      this.log.warn('render de e-mail falhou, enviando texto puro');
      return { texto: corpo };
    }
  }
}

function estadoPublico(estado: string): EstadoMensagem {
  return estado === 'ENVIADA' || estado === 'FALHA' ? estado : 'FILA';
}
