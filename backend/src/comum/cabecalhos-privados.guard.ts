import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Response } from 'express';

// Rotas publicas com token na URL (termo de consentimento, passaporte): toda resposta (sucesso,
// 404, 400, 429) sai sem cache e sem Referer. E guard (nao @Header) para valer tambem nas
// respostas de erro; roda antes do throttler de rota, entao o 429 tambem leva os cabecalhos.
@Injectable()
export class CabecalhosPrivadosGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const res = ctx.switchToHttp().getResponse<Response>();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return true;
  }
}
