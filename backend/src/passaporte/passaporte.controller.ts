import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { PassaporteService } from './passaporte.service';

// Qualquer usuario autenticado; sem @PermiteSenhaProvisoria (dado clinico). O isolamento e do
// banco (RLS por psicologo) E do where do service, ambos pelo token.
@Controller('pacientes/:pacienteId/passaportes')
export class PassaporteController {
  constructor(private readonly passaportes: PassaporteService) {}

  // 200 [{id, respondidoEm, comoEsta, sono, apetite, trazer, semana}]: decifrado, mais recente
  // primeiro, teto 20. Alheio ou inexistente = MESMO 404. Leitura: sem auditoria.
  @Get()
  listar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
  ) {
    return this.passaportes.listar(user, pacienteId);
  }

  // 201 {id, link, expiraEm}: o link (com o token) so aparece AQUI, uma vez.
  @Post()
  criar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
  ) {
    return this.passaportes.criar(user, pacienteId);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  cancelar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.passaportes.cancelar(user, pacienteId, id);
  }
}
