import { Module } from '@nestjs/common';
import { IA_CONFIG, lerConfigIa } from './ia.config';
import { IaClient } from './ia.client';

// Sem rota. Importado no AppModule para a config ser validada no boot (falha fechada).
@Module({
  providers: [
    { provide: IA_CONFIG, useFactory: () => lerConfigIa() },
    IaClient,
  ],
  exports: [IaClient, IA_CONFIG],
})
export class IaModule {}
