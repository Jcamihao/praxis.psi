import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { PendenciasController, PanoramaController } from './ficha.controller';
import { FichaService } from './ficha.service';

// PrismaModule e global. O cifrado e por aqui (dado clinico): CriptografiaModule; a trilha
// na mesma transacao: AuditoriaModule.
@Module({
  imports: [AuditoriaModule, CriptografiaModule],
  controllers: [PendenciasController, PanoramaController],
  providers: [FichaService],
})
export class FichaModule {}
