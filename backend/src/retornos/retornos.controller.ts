import {
  Body,
  Controller,
  Delete,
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

// 200 {retornoDias} (7-365). GET /eu passa a devolver o campo na Task 3.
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
