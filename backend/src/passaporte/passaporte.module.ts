import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import {
  CONVITE_CONFIG,
  lerConfigConvite,
} from '../convite-consentimento/convite.config';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { PassaporteController } from './passaporte.controller';
import { PassaportePublicoController } from './passaporte-publico.controller';
import { PassaportePublicoService } from './passaporte-publico.service';
import { PassaporteService } from './passaporte.service';

// PrismaModule e global. A config (PRAXIS_APP_URL, PRAXIS_TERMO_REVISADO) e validada no boot
// (falha fechada): o provider e criado quando o app sobe, como no ConviteConsentimentoModule.
// Criptografia e auditoria precisam ser importadas.
@Module({
  imports: [CriptografiaModule, AuditoriaModule],
  controllers: [PassaporteController, PassaportePublicoController],
  providers: [
    { provide: CONVITE_CONFIG, useFactory: () => lerConfigConvite() },
    PassaporteService,
    PassaportePublicoService,
  ],
})
export class PassaporteModule {}
