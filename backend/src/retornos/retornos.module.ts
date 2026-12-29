import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import {
  RetornosEuController,
  SessoesManuaisController,
} from './retornos.controller';
import { RetornosService } from './retornos.service';

// PrismaModule e global. Sem criptografia: sessao manual e so data (nada clinico).
@Module({
  imports: [AuditoriaModule],
  controllers: [SessoesManuaisController, RetornosEuController],
  providers: [RetornosService],
})
export class RetornosModule {}
