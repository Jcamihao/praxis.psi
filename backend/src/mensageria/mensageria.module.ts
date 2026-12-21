import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { MensagensController } from './mensagens.controller';
import { MensagensService } from './mensagens.service';
import { TRANSPORTE_EMAIL } from './transporte';
import { criarTransporteDoEnv } from './transporte-do-env';

// Mensageria (e-mail transacional via Resend). Transporte decidido por env: sem
// PRAXIS_RESEND_API_KEY nada quebra, as mensagens ficam em FILA e POST /mensagens/reenviar
// recupera quando a chave chegar. PrismaModule e global.
@Module({
  imports: [AuditoriaModule, CriptografiaModule],
  controllers: [MensagensController],
  providers: [
    MensagensService,
    {
      provide: TRANSPORTE_EMAIL,
      useFactory: () => criarTransporteDoEnv(process.env),
    },
  ],
  exports: [MensagensService],
})
export class MensageriaModule {}
