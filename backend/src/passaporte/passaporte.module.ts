import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import {
  CONVITE_CONFIG,
  lerConfigConvite,
} from '../convite-consentimento/convite.config';
import { PassaporteController } from './passaporte.controller';
import { PassaporteService } from './passaporte.service';

// PrismaModule e global. A config (PRAXIS_APP_URL, PRAXIS_TERMO_REVISADO) e validada no boot
// (falha fechada): o provider e criado quando o app sobe, como no ConviteConsentimentoModule.
@Module({
  imports: [AuditoriaModule],
  controllers: [PassaporteController],
  providers: [
    { provide: CONVITE_CONFIG, useFactory: () => lerConfigConvite() },
    PassaporteService,
  ],
})
export class PassaporteModule {}
