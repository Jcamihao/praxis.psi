import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { PendenciasController } from './ficha.controller';
import { FichaService } from './ficha.service';

// PrismaModule e global. O cifrado e por aqui (dado clinico): CriptografiaModule; a trilha
// na mesma transacao: AuditoriaModule.
@Module({
  imports: [AuditoriaModule, CriptografiaModule],
  controllers: [PendenciasController],
  providers: [FichaService],
})
export class FichaModule {}
