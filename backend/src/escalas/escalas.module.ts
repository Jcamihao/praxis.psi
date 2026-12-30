import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { EscalasController } from './escalas.controller';
import { EscalasService } from './escalas.service';

// PrismaModule e global. O cifrado e por aqui (dado clinico): CriptografiaModule; a trilha
// na mesma transacao: AuditoriaModule.
@Module({
  imports: [AuditoriaModule, CriptografiaModule],
  controllers: [EscalasController],
  providers: [EscalasService],
})
export class EscalasModule {}
