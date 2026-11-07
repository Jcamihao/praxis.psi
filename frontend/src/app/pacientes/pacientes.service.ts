import { HttpClient, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Injectable, inject } from '@angular/core';
import { EstadoConsentimento } from './consentimento.service';

// Confirmacao digitada pelo psicologo antes da exclusao LGPD (item 26). Exata, em maiusculas.
export const CONFIRMACAO_EXCLUSAO = 'EXCLUIR';

// Corpo das respostas de /pacientes (contrato.md, item 9).
export interface Paciente {
  id: string;
  nome: string;
  nascimento: string | null;
  telefone: string | null;
  email: string | null;
  criadoEm: string;
  // Vem em GET /pacientes e /pacientes/:id; POST e PATCH nao trazem (ausente = NENHUM ate recarregar).
  consentimento?: EstadoConsentimento;
}

export interface NovoPaciente {
  nome: string;
  nascimento?: string;
  telefone?: string;
  email?: string;
}

// No PATCH, null limpa o campo opcional.
export interface AtualizacaoPaciente {
  nome: string;
  nascimento: string | null;
  telefone: string | null;
  email: string | null;
}

@Injectable({ providedIn: 'root' })
export class PacientesService {
  private readonly http = inject(HttpClient);

  listar() {
    return this.http.get<Paciente[]>('/api/pacientes');
  }

  obter(id: string) {
    return this.http.get<Paciente>(`/api/pacientes/${id}`);
  }

  criar(corpo: NovoPaciente) {
    return this.http.post<Paciente>('/api/pacientes', corpo);
  }

  atualizar(id: string, corpo: AtualizacaoPaciente) {
    return this.http.patch<Paciente>(`/api/pacientes/${id}`, corpo);
  }

  // Arquivo JSON do paciente (item 26). So em memoria: quem chama monta o download.
  exportar(id: string): Observable<HttpResponse<Blob>> {
    return this.http.get(`/api/pacientes/${id}/exportar`, {
      observe: 'response',
      responseType: 'blob',
    });
  }

  // Exclusao por anonimizacao, irreversivel. O servidor so aceita a confirmacao exata.
  excluir(id: string) {
    return this.http.post<{ ok: true; excluidoEm: string }>(`/api/pacientes/${id}/excluir`, {
      confirmacao: CONFIRMACAO_EXCLUSAO,
    });
  }
}
