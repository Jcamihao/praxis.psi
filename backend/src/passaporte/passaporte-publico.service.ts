import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogio } from '../comum/relogio';
import {
  aadDe,
  CriptografiaService,
} from '../criptografia/criptografia.service';
import {
  hashToken,
  LINK_INVALIDO,
} from '../convite-consentimento/convite.token';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import type { PassaporteResponderDto } from './passaporte.dto';

type Dono = { clinicaId: string; psicologoId: string };

// Rotas PUBLICAS do passaporte (paciente, sem login). Tudo na transacao `runPassaporte`: o
// contexto e o hash do token; a clinica e o psicologo vem DO CONVITE. Qualquer motivo de "nao
// vale" (token desconhecido, expirado, cancelado, usado, psicologo desativado) e o MESMO 404.
// Nunca devolve dado do paciente. Nada e logado: nem token, nem hash, nem texto.
@Injectable()
export class PassaportePublicoService {
  constructor(
    private readonly tenant: TenantPrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly criptografia: CriptografiaService,
  ) {}

  abrir(token: string) {
    const hash = hashToken(token);
    return this.tenant.runPassaporte(hash, async (tx, assumirDono) => {
      const convite = await tx.passaporteConvite.findFirst({
        where: this.valido(hash),
        select: { clinicaId: true, psicologoId: true, expiraEm: true },
      });
      if (!convite) throw new NotFoundException(LINK_INVALIDO);
      await assumirDono(convite);
      const psicologo = await this.psicologoAtivo(tx, convite);
      return {
        clinica: psicologo.clinica.nome,
        psicologo: psicologo.nome,
        expiraEm: convite.expiraEm.toISOString(),
      };
    });
  }

  responder(token: string, dto: PassaporteResponderDto) {
    const hash = hashToken(token);
    return this.tenant.runPassaporte(hash, async (tx, assumirDono) => {
      // 1) convite -> USADO (condicional): clique duplo e duas abas = so um passa.
      const convite = await this.virar(tx, hash);
      await assumirDono(convite);
      // 2) psicologo desativado derruba o link (a transacao desfaz o UPDATE).
      await this.psicologoAtivo(tx, convite);
      // 3) resposta: id gerado no app (entra no AAD de cada coluna); notas viram texto antes de
      // cifrar; trazer/semana ausentes cifram string vazia.
      const id = randomUUID();
      const cifrar = (coluna: string, texto: string) =>
        this.criptografia.cifrar(
          convite.clinicaId,
          texto,
          aadDe('PassaporteResposta', coluna, id, convite.psicologoId),
        );
      await tx.passaporteResposta.create({
        data: {
          id,
          clinicaId: convite.clinicaId,
          psicologoId: convite.psicologoId,
          pacienteId: convite.pacienteId,
          conviteId: convite.id,
          comoEstaCifrado: cifrar('comoEstaCifrado', String(dto.comoEsta)),
          sonoCifrado: cifrar('sonoCifrado', String(dto.sono)),
          apetiteCifrado: cifrar('apetiteCifrado', String(dto.apetite)),
          trazerCifrado: cifrar('trazerCifrado', dto.trazer ?? ''),
          semanaCifrado: cifrar('semanaCifrado', dto.semana ?? ''),
          respondidoEm: relogio.agora(),
        },
      });
      // 4) trilha, na mesma transacao, sem conteudo. recursoId = paciente (o convite fica no join).
      await this.auditoria.registrar(
        tx,
        convite,
        'PACIENTE_RESPONDEU_PASSAPORTE',
        'Passaporte',
        convite.pacienteId,
      );
      return { ok: true as const };
    });
  }

  // UPDATE condicional PENDENTE e nao expirado -> USADO. 0 linhas = 404.
  private async virar(tx: Prisma.TransactionClient, hash: string) {
    const r = await tx.passaporteConvite.updateMany({
      where: this.valido(hash),
      data: { estado: 'USADO', usadoEm: relogio.agora() },
    });
    if (r.count !== 1) throw new NotFoundException(LINK_INVALIDO);
    return tx.passaporteConvite.findFirstOrThrow({
      where: { tokenHash: hash },
      select: {
        id: true,
        clinicaId: true,
        psicologoId: true,
        pacienteId: true,
      },
    });
  }

  // Convite que ainda vale: PENDENTE e dentro do prazo (expirado = expiraEm <= agora).
  private valido(hash: string) {
    return {
      tokenHash: hash,
      estado: 'PENDENTE',
      expiraEm: { gt: relogio.agora() },
    };
  }

  private async psicologoAtivo(tx: Prisma.TransactionClient, dono: Dono) {
    const p = await tx.psicologo.findFirst({
      where: { id: dono.psicologoId, clinicaId: dono.clinicaId, ativo: true },
      select: { nome: true, clinica: { select: { nome: true } } },
    });
    if (!p) throw new NotFoundException(LINK_INVALIDO);
    return p;
  }
}
