import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { AjustarRetornoDiasDto, RegistrarSessaoDto } from './retornos.dto';
import { RetornosService } from './retornos.service';

// Sem @PermiteSenhaProvisoria em nada daqui: rota de dado do paciente nasce bloqueada para
// senha provisoria (403 "Troca de senha obrigatoria"), igual as outras rotas clinicas.

// 201 {id, realizadaEm}. Alheio ou inexistente = MESMO 404 "Paciente nao encontrado".
@Controller('pacientes/:pacienteId/sessoes-manuais')
export class SessoesManuaisController {
  constructor(private readonly retornos: RetornosService) {}

  @Post()
  registrar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Body() dto: RegistrarSessaoDto,
  ) {
    return this.retornos.registrarSessao(
      user,
      pacienteId,
      new Date(dto.realizadaEm),
    );
  }

  // 204. Id de outro paciente, de colega ou inexistente = MESMO 404.
  @Delete(':id')
  @HttpCode(204)
  apagar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.retornos.apagarSessao(user, pacienteId, id);
  }
}

// 200 {retornoDias} (7-365). O GET /eu do auth.controller NAO expoe o campo: a lista abaixo
// devolve o prazo junto dos itens (decisao registrada no plano — nao ha rota nova em /eu).
@Controller('eu')
export class RetornosEuController {
  constructor(private readonly retornos: RetornosService) {}

  @Patch('retorno-dias')
  ajustar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Body() dto: AjustarRetornoDiasDto,
  ) {
    return this.retornos.ajustarPrazo(user, dto.retornoDias);
  }
}

// 200 { retornoDias, itens: [{pacienteId, nome, ultimaSessaoEm|null, diasSemSessao|null,
// faltas30d, motivo, mensagemPronta}] } — o shape exato do contrato; sem auditoria (leitura
// simples, spec 7). Nomes ja saem decifrados no service, so dos itens (max 200).
@Controller('retornos-a-vencer')
export class RetornosListaController {
  constructor(private readonly retornos: RetornosService) {}

  @Get()
  listar(@UsuarioAtual() user: UsuarioAutenticado) {
    return this.retornos.listar(user);
  }
}
