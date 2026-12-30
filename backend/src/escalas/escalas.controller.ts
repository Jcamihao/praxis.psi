import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { EscalasService } from './escalas.service';
import { RegistrarEscalaDto } from './escalas.dto';

// Sem @PermiteSenhaProvisoria em nada daqui: rota de dado do paciente nasce bloqueada para
// senha provisoria (403 "Troca de senha obrigatoria"), igual as outras rotas clinicas.

// Escalas Clinicas (item 83): escrita do psicologo sobre a serie do paciente. O GET (lista
// para o grafico) chega na Task 3. Paciente inexistente/alheio = o MESMO 404 "Paciente nao
// encontrado" das rotas de pacientes.
@Controller('pacientes/:pacienteId/escalas')
export class EscalasController {
  constructor(private readonly escalas: EscalasService) {}

  // 201 {id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado:'VIGENTE'}.
  // 400 com mensagem fixa, sem eco das respostas (dto + service).
  @Post()
  registrar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Body() dto: RegistrarEscalaDto,
  ) {
    return this.escalas.registrar(user, pacienteId, dto);
  }

  // 200 {id, estado:'INVALIDADA', invalidadoEm}. Inexistente, de colega ou ja invalidada = o
  // MESMO 404 "Aplicacao de escala nao encontrada" (sem oraculo de estado — spec 6, 3-way).
  @Post(':id/invalidar')
  @HttpCode(200)
  invalidar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.escalas.invalidar(user, pacienteId, id);
  }
}
