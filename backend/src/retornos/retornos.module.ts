import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { PacientesModule } from '../pacientes/pacientes.module';
import {
  RetornosEuController,
  RetornosListaController,
  SessoesManuaisController,
} from './retornos.controller';
import { RetornosService } from './retornos.service';

// PrismaModule e global. Sem criptografia direto daqui: sessao manual e so data (nada
// clinico); a lista decifra nome pelo PacientesService (mesmo caminho da lista de pacientes).
@Module({
  imports: [AuditoriaModule, PacientesModule],
  controllers: [
    SessoesManuaisController,
    RetornosEuController,
    RetornosListaController,
  ],
  providers: [RetornosService],
})
export class RetornosModule {}
