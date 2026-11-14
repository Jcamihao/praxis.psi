import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AgendaService } from './agenda.service';

describe('AgendaService', () => {
  let api: AgendaService;
  let http: HttpTestingController;
  const id = 'c1';
  const dados = {
    inicio: '2026-11-16T10:00:00-03:00',
    fim: '2026-11-16T11:00:00-03:00',
    modalidade: 'REMOTA' as const,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(AgendaService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lista janela da agenda geral com início e fim explícitos', () => {
    api.listar('2026-11-16T00:00:00-03:00', '2026-11-23T00:00:00-03:00').subscribe();
    const req = http.expectOne((r) => r.url === '/api/compromissos');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('inicio')).toBe('2026-11-16T00:00:00-03:00');
    expect(req.request.params.get('fim')).toBe('2026-11-23T00:00:00-03:00');
    req.flush([]);
  });

  it('consulta, conecta e desconecta Google com tipos de retorno restritos', () => {
    api.estadoGoogle().subscribe();
    http.expectOne('/api/google').flush({ conectado: false });
    api.conectar('CONSULTORIO').subscribe();
    const conectar = http.expectOne('/api/google/conectar');
    expect(conectar.request.method).toBe('POST');
    expect(conectar.request.body).toEqual({ tipoConta: 'CONSULTORIO' });
    conectar.flush({ url: 'https://accounts.example/oauth' });
    api.desconectar().subscribe();
    const desconectar = http.expectOne('/api/google');
    expect(desconectar.request.method).toBe('DELETE');
    desconectar.flush({ desconectado: true });
  });

  it('cria, edita, cancela e marca estado nos endpoints definidos', () => {
    api.criar(id, dados).subscribe();
    const criar = http.expectOne(`/api/pacientes/${id}/compromissos`);
    expect(criar.request.method).toBe('POST');
    expect(criar.request.body).toEqual(dados);
    criar.flush({ id: 'a1' });

    api.editar('a1', dados).subscribe();
    const editar = http.expectOne('/api/compromissos/a1');
    expect(editar.request.method).toBe('PATCH');
    expect(editar.request.body).toEqual(dados);
    editar.flush({ id: 'a1' });

    api.cancelar('a1').subscribe();
    const cancelar = http.expectOne('/api/compromissos/a1/cancelar');
    expect(cancelar.request.method).toBe('POST');
    expect(cancelar.request.body).toBeNull();
    cancelar.flush({ id: 'a1' });

    api.mudarEstado('a1', 'FALTOU').subscribe();
    const estado = http.expectOne('/api/compromissos/a1/estado');
    expect(estado.request.body).toEqual({ estado: 'FALTOU' });
    estado.flush({ id: 'a1' });
  });
});
